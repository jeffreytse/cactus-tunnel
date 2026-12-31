import { afterEach, describe, expect, test } from "@jest/globals";
import http from "http";
import WebSocket, { WebSocketServer } from "ws";
import Client from "../src/client";
import { explainEnd, toPrintable } from "../src/link-end";
import Server from "../src/server";
import {
  bridgePort,
  clientPort,
  connect,
  getFreePort,
  HOST,
  portOf,
  roundTrip,
  startServer,
  startTarget,
  stop,
  waitFor,
  waitForClose,
} from "./helpers";

const SERVER = "ws://tunnel.test";
const TARGET = "ssh.test:22";

describe("explaining how a connection ended", () => {
  const explain = (end: object, secret?: string) =>
    explainEnd(
      { opened: true, received: false, code: 1005, reason: "", ...end },
      { servers: [SERVER, "wss://backup.test"], target: TARGET, secret }
    );

  test.each([
    ["has the error", { opened: false, error: "ENOTFOUND" }, /tunnel\.test: ENOTFOUND$/],
    ["says that a browser doesn't tell", { opened: false }, /doesn't tell why/],
    ["tells who refused", { code: 1008, reason: "wrong secret" }, /server: wrong secret$/],
    ["names the target", { code: 1011, reason: "ECONNREFUSED" }, /ssh\.test:22: ECONNREFUSED$/],
  ])("%s", (_, end, expected) => {
    expect(explain(end)).toMatch(expected);
  });

  test("notices a server that knows no secrets", () => {
    expect(explain({}, "s3cret")).toMatch(/did not ask for the secret/);
    expect(explain({ received: true }, "s3cret")).toBeUndefined();
    // closed here, or a lost connection
    expect(explain({ code: 0 }, "s3cret")).toBeUndefined();
    expect(explain({ code: 1006 }, "s3cret")).toBeUndefined();
  });

  test("names every server that was tried", () => {
    const failures = [{ index: 1, error: "ECONNRESET" }, { index: 0 }];
    expect(explain({ opened: false, failures })).toMatch(
      /^can't.*wss:\/\/backup\.test: ECONNRESET Also, can't.*ws:\/\/tunnel\.test: the browser/
    );
  });

  test("has nothing to say about a normal end", () => {
    expect(explain({})).toBeUndefined();
  });

  test("can't control the terminal", () => {
    expect(toPrintable("a\x1b[2J\nb\x9b")).toBe("a?[2J?b?");
    expect(toPrintable("x".repeat(9999))).toHaveLength(1000);
  });
});

describe("telling why connections fail", () => {
  const cleanups: (() => Promise<unknown>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const startClient = async (
    options: { serverPort: number; target?: string; secret?: string },
    bridge = false
  ) => {
    const problems: string[] = [];
    const client = await new Promise<Client>((resolve) => {
      const created: Client = new Client({
        listen: { port: 0, hostname: HOST },
        server: `ws://${HOST}:${options.serverPort}`,
        target: options.target || `${HOST}:1`,
        secret: options.secret,
        ...(bridge ? { bridge: { port: 0, hostname: HOST } } : {}),
        onProblem: (message) => problems.push(message),
        callback: () => resolve(created),
      });
    });
    cleanups.push(() => stop(client));
    return { client, problems };
  };

  const serve = async (secret?: string) => {
    const server = await startServer(secret);
    cleanups.push(() => stop(server));
    return portOf((server.app as NonNullable<Server["app"]>).server);
  };

  const fail = async (client: Client) =>
    waitForClose(await connect(clientPort(client)));

  test("an unreachable server, without repeating it", async () => {
    const { client, problems } = await startClient({
      serverPort: await getFreePort(),
    });
    await fail(client);
    await fail(client);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/can't reach the tunnel server.*ECONNREFUSED/);
  });

  test("a proxy that refuses WebSockets", async () => {
    const refuse = (_: unknown, res: http.ServerResponse) =>
      res.writeHead(403).end();
    const proxy = http.createServer(refuse).on("upgrade", (_, socket) => {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    });
    await new Promise<void>((resolve) => proxy.listen(0, HOST, resolve));
    cleanups.push(() => new Promise((resolve) => proxy.close(resolve)));
    const { client, problems } = await startClient({
      serverPort: portOf(proxy),
    });
    await fail(client);
    expect(problems).toEqual([expect.stringMatching(/403/)]);
  });

  test("a wrong secret", async () => {
    const serverPort = await serve("right");
    const { client, problems } = await startClient({
      serverPort,
      secret: "wrong",
    });
    await fail(client);
    expect(problems).toEqual(["refused by the tunnel server: wrong secret"]);
  });

  test("a server that closes instead of asking for the secret", async () => {
    const old = new WebSocketServer({ port: 0, host: HOST });
    old.on("connection", (ws) => ws.close());
    await new Promise((resolve) => old.once("listening", resolve));
    cleanups.push(() => new Promise((resolve) => old.close(resolve)));
    const { port } = old.address() as { port: number };
    const { client, problems } = await startClient({
      serverPort: port,
      secret: "s3cret",
    });
    await fail(client);
    expect(problems).toEqual([expect.stringMatching(/did not ask/)]);
  });

  test.each([undefined, "s3cret"])(
    "a target that can't be reached, with secret %s",
    async (secret) => {
      const target = `${HOST}:${await getFreePort()}`;
      const { client, problems } = await startClient({
        serverPort: await serve(secret),
        target,
        secret,
      });
      await fail(client);
      expect(problems).toEqual([
        `the tunnel server can't reach the target ${target}: ECONNREFUSED`,
      ]);
    }
  );

  test("a target without a port", async () => {
    const { client, problems } = await startClient({
      serverPort: await serve(),
      target: "ssh.test",
    });
    await fail(client);
    expect(problems).toEqual([expect.stringMatching(/not a valid <host>/)]);
  });

  test("nothing, when the target closes or the user leaves", async () => {
    const target = await startTarget((socket) => socket.end("bye"));
    cleanups.push(target.close);
    const { client, problems } = await startClient({
      serverPort: await serve("s3cret"),
      target: `${HOST}:${target.port}`,
      secret: "s3cret",
    });
    await fail(client);
    (await connect(clientPort(client))).destroy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(problems).toEqual([]);
  });

  test("what the bridge reports, and shows it there until one works", async () => {
    const target = await startTarget();
    cleanups.push(target.close);
    const { client, problems } = await startClient(
      { serverPort: 1, target: `${HOST}:${target.port}` },
      true
    );
    const shown: string[] = [];
    const open = async () => {
      const ctrl = new WebSocket(`ws://${HOST}:${bridgePort(client)}/ctrl`);
      cleanups.push(async () => ctrl.terminate());
      ctrl.on("message", (message) => {
        const { type, data } = JSON.parse(message.toString());
        if (type === "problem") shown.push(data);
      });
      await new Promise((resolve) => ctrl.once("open", resolve));
      return ctrl;
    };
    const ctrl = await open();
    for (const bad of ["not json", "null", '{"type":"end"}']) ctrl.send(bad);
    const end = { opened: false, received: false, code: 0, reason: "" };
    ctrl.send(JSON.stringify({ type: "end", data: end }));
    await waitFor(() => shown.length === 1, "the problem");
    expect(problems).toEqual(shown);
    expect(shown[0]).toMatch(/can't reach the tunnel server/);

    // a page that opens later shows it too
    await open();
    await waitFor(() => shown.length === 2, "the problem in the new page");
    client.setProblem("");
    await waitFor(() => shown.length === 3, "the all-clear");
    expect(shown[2]).toBe("");
    expect(problems).toHaveLength(1);
  });

  test("clears the problem once a connection works", async () => {
    const target = await startTarget();
    cleanups.push(target.close);
    const { client } = await startClient({
      serverPort: await serve(),
      target: `${HOST}:${await getFreePort()}`,
    });
    await fail(client);
    expect(client.meta.problem.message).not.toBe("");
    client.options.target = `${HOST}:${target.port}`;
    const socket = await connect(clientPort(client));
    await roundTrip(socket, Buffer.from("hi"));
    expect(client.meta.problem.message).toBe("");
    socket.destroy();
  });
});
