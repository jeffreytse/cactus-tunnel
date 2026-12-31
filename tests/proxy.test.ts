import { afterEach, describe, expect, test } from "@jest/globals";
import { randomBytes } from "crypto";
import http from "http";
import net from "net";
import { WebSocketServer } from "ws";
import Client from "../src/client";
import { keepAlive } from "../src/core";
import { findProxy, nameProxy, parseProxy } from "../src/proxy";
import Server from "../src/server";
import {
  clientPort,
  connect,
  getFreePort,
  HOST,
  portOf,
  roundTrip,
  startServer,
  startTarget,
  stop,
  waitForClose,
} from "./helpers";

describe("the address of a proxy", () => {
  test("may leave out the scheme", () => {
    expect(parseProxy("proxy.test:3128").href).toBe("http://proxy.test:3128/");
  });

  test("is shown without the password", () => {
    expect(nameProxy("https://me:secret@proxy.test:3128")).toBe(
      "https://proxy.test:3128"
    );
  });

  test("has to be one of an HTTP proxy", () => {
    expect(() => parseProxy("socks5://proxy.test")).toThrow(/socks5:.*only/);
    expect(() => parseProxy("http://me:secret@")).toThrow(/not valid\.$/);
  });
});

describe("the proxy of the environment", () => {
  const PROXY = "http://proxy.test:3128";
  const WSS = "wss://a.tunnel.test";

  test.each([
    ["HTTPS_PROXY for wss", WSS, { HTTPS_PROXY: PROXY }, PROXY],
    ["HTTP_PROXY for ws", "ws://tunnel.test", { http_proxy: PROXY }, PROXY],
    ["not the one for ws", WSS, { HTTP_PROXY: PROXY }, undefined],
    ["ALL_PROXY for the rest", WSS, { ALL_PROXY: PROXY }, PROXY],
    ["small letters first", WSS, { https_proxy: PROXY, HTTPS_PROXY: "x" }, PROXY],
    ["none by default", WSS, {}, undefined],
    ["none if empty", WSS, { HTTPS_PROXY: "" }, undefined],
    ["none for a broken address", "1.2.3.4:7800", { ALL_PROXY: PROXY }, undefined],
  ])("is %s", (_, server, env, expected) => {
    expect(findProxy(server, env)).toBe(expected);
  });

  test.each(["localhost", "127.0.0.1", "[::1]"])("is not for %s", (host) => {
    expect(findProxy(`ws://${host}:7800`, { HTTP_PROXY: PROXY })).toBeUndefined();
  });

  test.each([
    ["*", true],
    ["other.test, a.tunnel.test", true],
    ["tunnel.test", true],
    [".tunnel.test", true],
    ["*.tunnel.test", true],
    ["Tunnel.Test:443", true],
    ["tunnel.test:80", false],
    ["nel.test", false],
    ["", false],
  ])("with NO_PROXY=%s is skipped: %s", (NO_PROXY, isSkipped) => {
    const proxy = findProxy(WSS, { HTTPS_PROXY: PROXY, NO_PROXY });
    expect(proxy).toBe(isSkipped ? undefined : PROXY);
  });

  test("knows IPv6 addresses in NO_PROXY", () => {
    const env = { ALL_PROXY: PROXY };
    const server = "ws://[2001:db8::1]:7800";
    expect(findProxy(server, { ...env, NO_PROXY: "2001:db8::1" })).toBeUndefined();
    expect(findProxy(server, { ...env, NO_PROXY: "[2001:db8::1]:7800" })).toBeUndefined();
    expect(findProxy(server, { ...env, NO_PROXY: "[2001:db8::1]:80" })).toBe(PROXY);
  });
});

describe("direct mode through a proxy", () => {
  const cleanups: (() => Promise<unknown>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  /** A proxy that wants a password, and keeps what it was asked for. */
  const startProxy = async () => {
    const requests: string[] = [];
    const sockets = new Set<net.Socket>();
    const proxy = http.createServer();
    proxy.on("connection", (socket) => sockets.add(socket));
    proxy.on("connect", (req, socket) => {
      requests.push(`${req.url}`);
      const expected = `Basic ${Buffer.from("me:p@ss").toString("base64")}`;
      if (req.headers["proxy-authorization"] !== expected) {
        socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      const [host, port] = `${req.url}`.split(":");
      const remote = net.connect(Number(port), host, () => {
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        remote.pipe(socket).pipe(remote);
      });
      remote.on("error", () => socket.destroy());
      socket.on("error", () => remote.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, HOST, resolve));
    cleanups.push(
      () =>
        new Promise((resolve) => {
          sockets.forEach((socket) => socket.destroy());
          proxy.close(resolve);
        })
    );
    return { port: portOf(proxy), requests };
  };

  const startClient = async (proxy: string, secret?: string) => {
    const target = await startTarget();
    cleanups.push(target.close);
    const server = await startServer(secret);
    cleanups.push(() => stop(server));
    const { server: web } = server.app as NonNullable<Server["app"]>;
    const problems: string[] = [];
    const client = await new Promise<Client>((resolve) => {
      const created: Client = new Client({
        listen: { port: 0, hostname: HOST },
        server: `ws://${HOST}:${portOf(web)}`,
        target: `${HOST}:${target.port}`,
        proxy,
        secret,
        onProblem: (message) => problems.push(message),
        callback: () => resolve(created),
      });
    });
    cleanups.push(() => stop(client));
    return { client, problems, serverPort: portOf(web) };
  };

  test.each([undefined, "s3cret"])("carries data, with secret %s", async (secret) => {
    const proxy = await startProxy();
    const { client, problems, serverPort } = await startClient(
      `http://me:p%40ss@${HOST}:${proxy.port}`,
      secret
    );
    const payload = randomBytes(2 * 1024 * 1024);
    const sockets = await Promise.all(
      [1, 2, 3].map(() => connect(clientPort(client)))
    );
    const answers = await Promise.all(
      sockets.map((socket) => roundTrip(socket, payload))
    );
    answers.forEach((answer) => expect(answer.equals(payload)).toBe(true));
    sockets.forEach((socket) => socket.destroy());
    expect(proxy.requests).toEqual(Array(3).fill(`${HOST}:${serverPort}`));
    expect(problems).toEqual([]);
  });

  test("tells that the proxy refused, without the password", async () => {
    const proxy = await startProxy();
    const { client, problems } = await startClient(
      `http://me:wrong@${HOST}:${proxy.port}`
    );
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([
      expect.stringMatching(
        /the proxy http:\/\/127\.0\.0\.1:\d+ refused: 407 Proxy Authentication Required$/
      ),
    ]);
  });

  test("tells that the proxy can't be reached", async () => {
    const { client, problems } = await startClient(
      `${HOST}:${await getFreePort()}`
    );
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([
      expect.stringMatching(/ECONNREFUSED.*through the proxy http:/),
    ]);
  });

  test("does not start with a proxy it can't use", () => {
    expect(
      () =>
        new Client({
          listen: { port: 0, hostname: HOST },
          server: "wss://tunnel.test",
          target: "ssh.test:22",
          proxy: "socks5://proxy.test",
        })
    ).toThrow(/not supported/);
  });
});

test("a silent connection is kept alive", async () => {
  const server = new WebSocketServer({ port: 0, host: HOST });
  const pinged = new Promise((resolve) =>
    server.on("connection", (ws) => {
      ws.once("ping", resolve);
      keepAlive(ws, 10);
    })
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as net.AddressInfo;
  const { default: WebSocket } = await import("ws");
  const ws = new WebSocket(`ws://${HOST}:${port}`);
  keepAlive(ws, 10);
  await pinged;
  ws.terminate();
  await new Promise((resolve) => server.close(resolve));
});
