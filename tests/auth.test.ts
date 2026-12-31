import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { randomBytes } from "crypto";
import { createServer, Server as TcpServer } from "net";
import WebSocket, { WebSocketServer } from "ws";
import Client from "../src/client";
import { WebServer } from "../src/core";
import Server from "../src/server";
import { formAuthConnStr } from "../src/utils";
import {
  bridgePort,
  clientPort,
  connect,
  HOST,
  portOf,
  roundTrip,
  startClient,
  startServer,
  startTarget,
  stop,
  TcpTarget,
  waitFor,
  waitForClose,
} from "./helpers";

const SECRET = "correct horse battery staple";

/** Does what the bridge page does, and can change what it relays. */
const startBridge = (
  client: Client,
  serverPort: number,
  tamper = (query: string) => query
) => {
  const connStrs: string[] = [];
  const relayed: Buffer[] = [];
  const url = `ws://${HOST}:${bridgePort(client)}`;
  const ctrl = new WebSocket(`${url}/ctrl`);
  ctrl.on("message", (message) => {
    const { id, connStr } = JSON.parse(message.toString()).data;
    connStrs.push(connStr);
    const local = new WebSocket(`${url}/data?id=${id}`);
    // only ever the server of the test, wherever the message points to
    const query = tamper(new URL(connStr).search);
    const remote = new WebSocket(`ws://${HOST}:${serverPort}/tunnel${query}`);
    const join = (from: WebSocket, to: WebSocket) => {
      const early: Buffer[] = [];
      to.on("open", () => early.forEach((data) => to.send(data)));
      from.on("message", (data: Buffer) => {
        relayed.push(data);
        if (to.readyState === WebSocket.CONNECTING) early.push(data);
        else if (to.readyState === WebSocket.OPEN) to.send(data);
      });
      from.on("error", () => undefined);
      from.on("close", () => {
        if (to.readyState === WebSocket.OPEN) to.close();
        else to.on("open", () => to.close());
      });
    };
    join(local, remote);
    join(remote, local);
  });
  return { connStrs, relayed };
};

describe("shared secret", () => {
  let target: TcpTarget;
  let cleanups: (() => Promise<unknown>)[];
  let accepted: number;

  const serve = async (secret?: string) => {
    const server: Server = await startServer(secret);
    cleanups.push(() => stop(server));
    return portOf((server.app as WebServer).server);
  };

  const join = async (serverPort: number, bridge: boolean, secret?: string) => {
    const client = await startClient(serverPort, target.port, bridge, secret);
    cleanups.push(() => stop(client));
    return client;
  };

  beforeEach(async () => {
    cleanups = [];
    accepted = 0;
    target = await startTarget((socket) => {
      accepted++;
      socket.pipe(socket);
    });
  });

  afterEach(async () => {
    // clients first, as servers wait for their connections
    for (const cleanup of cleanups.reverse()) await cleanup();
    await target.close();
  });

  describe.each([
    ["direct", false],
    ["bridge", true],
  ])("in %s mode", (_, bridge) => {
    test("carries data when both sides have the same one", async () => {
      const serverPort = await serve(SECRET);
      const client = await join(serverPort, bridge, SECRET);
      const seen = bridge ? startBridge(client, serverPort) : undefined;
      const payloads = Array.from({ length: 10 }, () => randomBytes(300000));
      const results = await Promise.all(
        payloads.map(async (payload) => {
          const socket = await connect(clientPort(client));
          const echoed = await roundTrip(socket, payload);
          socket.destroy();
          return echoed.equals(payload);
        })
      );
      expect(results).toEqual(payloads.map(() => true));

      if (!seen) return;
      // whoever relays never sees it
      expect(seen.connStrs[0]).toBe(
        formAuthConnStr(`ws://${HOST}:${serverPort}`, "mux")
      );
      expect(decodeURIComponent(seen.connStrs.join())).not.toContain(SECRET);
      expect(Buffer.concat(seen.relayed).includes(SECRET)).toBe(false);
    });

    test.each([
      ["the client has another one", SECRET, "wrong"],
      ["the client has none", SECRET, undefined],
      ["the server has none", undefined, SECRET],
    ])("connects to nothing when %s", async (_, ofServer, ofClient) => {
      const serverPort = await serve(ofServer);
      const client = await join(serverPort, bridge, ofClient);
      if (bridge) startBridge(client, serverPort);
      const socket = await connect(clientPort(client));
      socket.write("hello");
      await waitForClose(socket);
      expect(accepted).toBe(0);
    });
  });

  test("connects to nothing when the target is changed on the way", async () => {
    let elsewhere = 0;
    const other = await startTarget(() => elsewhere++);
    cleanups.push(() => other.close());
    const serverPort = await serve(SECRET);
    const client = await join(serverPort, true, SECRET);
    startBridge(
      client,
      serverPort,
      () => `?auth=${encodeURIComponent(`${HOST}:${other.port}`)}`
    );
    const socket = await connect(clientPort(client));
    await waitForClose(socket);
    expect([accepted, elsewhere]).toEqual([0, 0]);
  });

  test("refuses an answer that was recorded before", async () => {
    const serverPort = await serve(SECRET);
    const url = formAuthConnStr(
      `ws://${HOST}:${serverPort}`,
      `${HOST}:${target.port}`
    );
    // a proxy between client and server that records what the client sends
    const recorded: Buffer[] = [];
    const proxy = new WebSocketServer({ port: 0, host: HOST });
    await new Promise((resolve) => proxy.once("listening", resolve));
    cleanups.push(() => new Promise((resolve) => proxy.close(resolve)));
    proxy.on("connection", (local) => {
      const remote = new WebSocket(url);
      remote.on("message", (data) => local.send(data));
      remote.on("close", () => local.close());
      local.on("message", (data: Buffer) => {
        recorded.push(data);
        remote.send(data);
      });
      local.on("close", () => remote.close());
    });
    const proxyPort = (proxy.address() as { port: number }).port;
    const client = await join(proxyPort, false, SECRET);
    const socket = await connect(clientPort(client));
    expect(`${await roundTrip(socket, Buffer.from("ok"))}`).toBe("ok");
    socket.destroy();
    expect(accepted).toBe(1);
    expect(recorded[0].length).toBe(32);

    const replay = new WebSocket(url);
    const code = new Promise((resolve) => replay.once("close", resolve));
    replay.once("message", () => replay.send(recorded[0]));
    expect(await code).toBe(1008);
    expect(accepted).toBe(1);
  });

  test("closes the tunnel when the local side leaves during the check", async () => {
    // never sends a challenge
    let open = 0;
    const silent = new WebSocketServer({ port: 0, host: HOST });
    await new Promise((resolve) => silent.once("listening", resolve));
    cleanups.push(() => new Promise((resolve) => silent.close(resolve)));
    let challenge: () => void = () => undefined;
    silent.on("connection", (ws) => {
      open++;
      ws.on("close", () => open--);
      challenge = () => ws.send(randomBytes(32));
    });
    const { port } = silent.address() as { port: number };
    const client = await join(port, false, SECRET);
    const socket = await connect(clientPort(client));
    await waitFor(() => open === 1, "tunnel");
    socket.resetAndDestroy();
    await waitFor(() => client.meta.clients.length === 0, "disconnect");
    challenge();
    await waitFor(() => open === 0, "tunnel to close");
  });

  test("closes the local connection when the server is unreachable", async () => {
    const unused: TcpServer = createServer();
    await new Promise<void>((resolve) => unused.listen(0, HOST, resolve));
    const port = portOf(unused);
    await new Promise((resolve) => unused.close(resolve));
    const client = await join(port, false, SECRET);
    await waitForClose(await connect(clientPort(client)));
  });

  test("must not be empty", () => {
    const listen = { port: 0, hostname: HOST };
    expect(() => new Server({ listen, secret: "" })).toThrow("empty");
    expect(
      () => new Client({ listen, server: "", target: "", secret: "" })
    ).toThrow("empty");
  });
});
