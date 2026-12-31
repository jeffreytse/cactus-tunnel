import { afterEach, describe, expect, test } from "@jest/globals";
import { ChildProcess, spawn } from "child_process";
import net from "net";
import path from "path";
import WebSocket from "ws";
import { sleep } from "../src/utils";

const CLI = path.join(__dirname, "../bin/cactus-tunnel.js");
const HOST = "127.0.0.1";

const getFreePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, HOST, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

const connect = (port: number): Promise<net.Socket> =>
  new Promise((resolve, reject) => {
    const socket: net.Socket = net.connect(port, HOST);
    socket.once("connect", () => {
      socket.off("error", reject);
      socket.on("error", () => undefined);
      resolve(socket);
    });
    socket.once("error", reject);
  });

const openWs = (port: number, route: string): Promise<WebSocket> =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://${HOST}:${port}${route}`);
    ws.on("error", () => undefined);
    ws.on("open", () => resolve(ws));
  });

// a reserved opcode in an unmasked frame violates the WebSocket protocol
const sendInvalidFrame = (ws: WebSocket) =>
  (ws as unknown as { _socket: net.Socket })._socket.write(
    Buffer.from([0x83, 0x00])
  );

// Runs real processes, since the point is that they stay alive.
describe("misbehaving peers do not crash the process", () => {
  let child: ChildProcess;

  const start = async (port: number, ...args: string[]) => {
    child = spawn(process.execPath, [CLI, ...args], { stdio: "ignore" });
    for (let i = 0; i < 100; i++) {
      try {
        (await connect(port)).destroy();
        return;
      } catch {
        await sleep(50);
      }
    }
    throw new Error(`nothing is listening on port ${port}`);
  };

  const startBridge = async () => {
    const local = await getFreePort();
    const bridge = await getFreePort();
    await start(
      bridge,
      ...["client", `ws://${HOST}:1`, "a:1", "-b", "--no-browser"],
      ...["-p", `${local}`, "-bp", `${bridge}`, "-bh", HOST]
    );
    return { local, bridge };
  };

  const nextRequest = (ctrl: WebSocket) =>
    new Promise<{ id: string }>((resolve) =>
      ctrl.once("message", (message) =>
        resolve(JSON.parse(message.toString()).data)
      )
    );

  /** Connects a bridge to a server that can't multiplex. */
  const openCtrl = async (bridge: number) => {
    const ctrl = new WebSocket(`ws://${HOST}:${bridge}/ctrl`);
    ctrl.on("error", () => undefined);
    const { id } = await nextRequest(ctrl);
    (await openWs(bridge, `/data?id=${id}`)).close();
    return ctrl;
  };

  const expectAlive = async (port: number) => {
    await sleep(500);
    expect(child.exitCode).toBeNull();
    (await connect(port)).destroy();
  };

  afterEach(async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
  });

  test.each(["not json", "null", "{}"])(
    "bridge receives the ctrl message %s",
    async (message) => {
      const { bridge } = await startBridge();
      (await openWs(bridge, "/ctrl")).send(message);
      await expectAlive(bridge);
    }
  );

  test.each(["/ctrl", "/data"])(
    "bridge receives an invalid frame on %s",
    async (route) => {
      const { bridge } = await startBridge();
      sendInvalidFrame(await openWs(bridge, route));
      await expectAlive(bridge);
    }
  );

  test("bridge receives an invalid frame in a connection", async () => {
    const { local, bridge } = await startBridge();
    const ctrl = await openCtrl(bridge);
    await sleep(100);
    const request = nextRequest(ctrl);
    const socket = await connect(local);
    const closed = new Promise((resolve) => socket.once("close", resolve));
    socket.resume();
    const { id } = await request;
    sendInvalidFrame(await openWs(bridge, `/data?id=${id}`));
    await closed;
    await expectAlive(bridge);
  });

  test("local connection is reset while waiting for the bridge", async () => {
    const { local } = await startBridge();
    const socket = await connect(local);
    await sleep(200);
    socket.resetAndDestroy();
    await expectAlive(local);
  });

  test("abandoned connections do not take over the bridge", async () => {
    const { local, bridge } = await startBridge();
    const socket = await connect(local);
    await sleep(200);
    socket.resetAndDestroy();
    await sleep(200);

    let requests = 0;
    const ctrl = await openCtrl(bridge);
    ctrl.on("message", () => requests++);
    await expectAlive(bridge);
    expect(requests).toBe(0);
  });

  test("server receives garbage from a multiplexing client", async () => {
    const port = await getFreePort();
    await start(port, "server", "-p", `${port}`, "-h", HOST);
    const ws = await openWs(port, "/tunnel?mux=1");
    const closed = new Promise((resolve) => ws.once("close", resolve));
    // an invalid target, then an oversized frame
    ws.send(Buffer.from("020000000100000003" + "613a62", "hex"));
    ws.send(Buffer.alloc(32, 0xff));
    await closed;
    await expectAlive(port);
  });

  test("server receives an invalid frame after an invalid target", async () => {
    const port = await getFreePort();
    await start(port, "server", "-p", `${port}`, "-h", HOST);
    const ws = new WebSocket(`ws://${HOST}:${port}/tunnel`);
    ws.on("error", () => undefined);
    await new Promise<void>((resolve) => {
      ws.on("open", () => {
        sendInvalidFrame(ws);
        resolve();
      });
    });
    await expectAlive(port);
  });
});
