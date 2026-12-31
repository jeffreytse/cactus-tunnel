// `jest` stays global here: only then is jest.mock hoisted above the imports
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import http from "http";
import open from "open";
import { AddressInfo, Socket } from "net";
import WebSocket from "ws";
import Client from "../src/client";
import { sleep } from "../src/utils";
import {
  bridgePort,
  clientPort,
  connect,
  startClient,
  stop,
  waitFor,
  waitForClose,
} from "./helpers";

jest.mock("open", () => ({ __esModule: true, default: jest.fn() }));

const openMock = open as unknown as jest.Mock;

describe("client side of the bridge", () => {
  let client: Client;
  let sockets: WebSocket[];

  const openWs = (path: string, origin?: string): Promise<WebSocket> =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${bridgePort(client)}${path}`,
        { origin }
      );
      sockets.push(ws);
      ws.once("open", () => resolve(ws));
      ws.once("error", reject);
    });

  beforeEach(async () => {
    openMock.mockClear();
    sockets = [];
    // the tunnel server is never contacted here: the bridge does that
    client = await startClient(1, 1, true);
  });

  afterEach(async () => {
    sockets.forEach((ws) => ws.terminate());
    await stop(client);
  });

  /** Resolves with the data of the next connect request. */
  const nextRequest = (ctrl: WebSocket) =>
    new Promise<{ id: string; query: string }>((resolve) =>
      ctrl.once("message", (message) => {
        const { type, data } = JSON.parse(message.toString());
        expect(type).toBe("connect");
        resolve(data);
      })
    );

  const nextData = (source: WebSocket | Socket) =>
    new Promise<string>((resolve) =>
      (source as WebSocket).once(
        source instanceof WebSocket ? "message" : "data",
        (data: Buffer) => resolve(data.toString())
      )
    );

  /** Connects a bridge to a server that can't multiplex. */
  const openCtrl = async (origin?: string) => {
    const ctrl = new WebSocket(`ws://127.0.0.1:${bridgePort(client)}/ctrl`, {
      origin,
    });
    sockets.push(ctrl);
    const { id, query } = await nextRequest(ctrl);
    expect(query).toBe("mux=1");
    (await openWs(`/data?id=${id}`)).close();
    return ctrl;
  };

  const closed = (ws: WebSocket) =>
    new Promise((resolve) => ws.once("close", resolve));

  test("is opened while the bridge is connected", async () => {
    expect(client.isBridgeOpened()).toBe(false);
    const origin = `http://127.0.0.1:${bridgePort(client)}`;
    const ctrl = await openWs("/ctrl", origin);
    await waitFor(() => client.isBridgeOpened(), "bridge");
    expect(client.meta.bridge.origin).toBe(origin);

    ctrl.close();
    await waitFor(() => !client.isBridgeOpened(), "bridge to close");
  });

  test("refuses other websites, and keeps its bridge", async () => {
    const own = await openWs("/ctrl");
    let messages = 0;
    for (const path of ["/ctrl", "/data?id=1"]) {
      const other = await openWs(path, "https://evil.test");
      other.on("message", () => messages++);
      expect(await closed(other)).toBe(1008);
    }
    expect(messages).toBe(0);
    expect(own.readyState).toBe(WebSocket.OPEN);
    expect(client.isBridgeOpened()).toBe(true);
  });

  test("tells only its own page which server to connect", async () => {
    const ask = (host: string, origin?: string) =>
      new Promise<{ status?: number; body: string }>((resolve, reject) => {
        const headers = { host, ...(origin ? { origin } : {}) };
        http
          .get(
            { host: "127.0.0.1", port: bridgePort(client), path: "/server", headers },
            (res) => {
              let body = "";
              res.on("data", (data) => (body += data));
              res.on("end", () => resolve({ status: res.statusCode, body }));
            }
          )
          .on("error", reject);
      });
    const own = `127.0.0.1:${bridgePort(client)}`;
    const answer = await ask(own);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({
      tunnelUrls: ["ws://127.0.0.1:1/tunnel"],
      query: "mux=1",
    });
    // a website whose name resolves to here, and another website
    expect((await ask("evil.test")).status).toBe(403);
    expect((await ask(own, "https://evil.test")).status).toBe(403);
  });

  test("replaces the previous bridge when a new one arrives", async () => {
    const first = await openWs("/ctrl");
    const firstClosed = closed(first);
    await openWs("/ctrl");
    await firstClosed;
    await sleep(100);
    expect(client.isBridgeOpened()).toBe(true);
  });

  test("holds a connection until the bridge arrives, then relays data", async () => {
    // connect before any bridge exists
    const local = await connect(clientPort(client));
    local.write("to bridge");
    await waitFor(() => client.meta.clients.length === 1, "connection");

    const ctrl = await openCtrl();
    const { id, query } = await nextRequest(ctrl);
    expect(query).toBe("target=127.0.0.1%3A1");

    const data = new WebSocket(
      `ws://127.0.0.1:${bridgePort(client)}/data?id=${id}`
    );
    sockets.push(data);
    expect(await nextData(data)).toBe("to bridge");

    const downstream = nextData(local);
    data.send(Buffer.from("to local"));
    expect(await downstream).toBe("to local");
    local.destroy();
  });

  test("gives every connection its own data tunnel", async () => {
    const ctrl = await openCtrl();
    await sleep(100);
    const open = async (path: string) => {
      const request = nextRequest(ctrl);
      const local = await connect(clientPort(client));
      const { id } = await request;
      return { local, id, data: await openWs(`${path}${id}`) };
    };
    const first = await open("/data?id=");
    const second = await open("/data?id=");
    expect(first.id).not.toBe(second.id);

    const received = [nextData(first.local), nextData(second.local)];
    second.data.send(Buffer.from("two"));
    first.data.send(Buffer.from("one"));
    expect(await Promise.all(received)).toEqual(["one", "two"]);

    // closing one leaves the other open
    first.data.close();
    await waitForClose(first.local);
    const reply = nextData(second.data);
    second.local.write("still here");
    expect(await reply).toBe("still here");
    second.local.destroy();
  });

  test("refuses data tunnels it did not ask for", async () => {
    const ctrl = await openCtrl();
    await sleep(100);
    const request = nextRequest(ctrl);
    const local = await connect(clientPort(client));
    const { id } = await request;
    await closed(await openWs("/data"));
    await closed(await openWs("/data?id=unknown"));

    // an id works only once
    await openWs(`/data?id=${id}`);
    await closed(await openWs(`/data?id=${id}`));
    local.destroy();
  });

  test("does not request a tunnel for a connection that is gone", async () => {
    const local = await connect(clientPort(client));
    await waitFor(() => client.meta.clients.length === 1, "connection");
    local.resetAndDestroy();
    await waitFor(() => client.meta.clients.length === 0, "cleanup");
    await openCtrl();
    await sleep(100);
    expect(client.meta.bridge.pending.size).toBe(0);
  });

  test("close() completes while a bridge is connected", async () => {
    const temporary = client;
    await openWs("/ctrl");
    const result = await Promise.race([
      stop(temporary).then(() => "closed"),
      sleep(1000).then(() => "timeout"),
    ]);
    // hand afterEach a fresh client, since this one is already closing
    sockets.forEach((ws) => ws.terminate());
    client = await startClient(1, 1, true);
    expect(result).toBe("closed");
  });

  test("keeps the bridge to this machine unless told otherwise", async () => {
    const listen = (hostname?: string) =>
      new Promise<string>((resolve) => {
        const app = client.createBridge({
          port: 0,
          hostname,
          callback: (server) => {
            const { address } = server?.address() as AddressInfo;
            app.server.close(() => resolve(address));
          },
        });
      });
    expect(await listen()).toBe("127.0.0.1");
    expect(await listen("0.0.0.0")).toBe("0.0.0.0");
  });

  describe("bridge url", () => {
    test("uses a reachable address for a wildcard hostname", () => {
      client.options.bridge = { port: 7900, hostname: "0.0.0.0" };
      expect(client.getBridgeUrl()).toBe("http://127.0.0.1:7900");
    });

    test("defaults to localhost", () => {
      client.options.bridge = { port: 7900 };
      expect(client.getBridgeUrl()).toBe("http://localhost:7900");
    });
  });

  describe("auto open", () => {
    test("opens the browser when no bridge shows up", async () => {
      expect(await client.autoOpenBridge("http://bridge.test", 1)).toBe(true);
      expect(openMock).toHaveBeenCalledTimes(1);
      expect(openMock).toHaveBeenCalledWith("http://bridge.test");
    });

    test("does not open the browser when a bridge connects in time", async () => {
      const result = client.autoOpenBridge("http://bridge.test", 6);
      await openWs("/ctrl");
      expect(await result).toBe(false);
      expect(openMock).not.toHaveBeenCalled();
    });
  });
});
