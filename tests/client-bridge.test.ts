// `jest` stays global here: only then is jest.mock hoisted above the imports
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import open from "open";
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

  test("is opened only once both tunnels are connected", async () => {
    await openWs("/ctrl", "http://bridge.test");
    await waitFor(() => !!client.meta.bridge.ctrl, "ctrl tunnel");
    expect(client.meta.bridge.origin).toBe("http://bridge.test");
    expect(client.isBridgeOpened()).toBe(false);

    await openWs("/data");
    await waitFor(() => client.isBridgeOpened(), "bridge");
    expect(client.meta.bridge.status).toBe("waiting");
  });

  test.each(["/ctrl", "/data"])(
    "goes back to preparing when %s disconnects",
    async (path) => {
      await openWs("/ctrl");
      await openWs("/data");
      await waitFor(() => client.isBridgeOpened(), "bridge");

      sockets[path === "/ctrl" ? 0 : 1].close();

      await waitFor(() => !client.isBridgeOpened(), "bridge to close");
      expect(client.meta.bridge.status).toBe("preparing");
    }
  );

  test.each(["/ctrl", "/data"])(
    "disconnects the previous %s tunnel when a new one arrives",
    async (path) => {
      const first = await openWs(path);
      const closed = new Promise((resolve) => first.once("close", resolve));
      await openWs(path);
      await closed;
    }
  );

  // Known bug: the close handler of the replaced socket clears its successor.
  test.failing.each(["ctrl", "data"] as const)(
    "keeps the new %s tunnel after replacing the previous one",
    async (name) => {
      const first = await openWs(`/${name}`);
      const closed = new Promise((resolve) => first.once("close", resolve));
      await openWs(`/${name}`);
      await closed;
      await sleep(100);
      expect(client.meta.bridge[name]).not.toBeNull();
    }
  );

  test("holds a connection until the bridge confirms it, then relays data", async () => {
    // connect before any bridge exists
    const local = await connect(clientPort(client));
    const ctrl = await openWs("/ctrl");
    const request = new Promise<string>((resolve) =>
      ctrl.once("message", (data) => resolve(data.toString()))
    );
    const data = await openWs("/data");

    expect(JSON.parse(await request)).toEqual({
      type: "connect",
      data: { connStr: "ws://127.0.0.1:1/tunnel?target=127.0.0.1%3A1" },
    });
    expect(client.meta.clients).toHaveLength(0);

    ctrl.send(JSON.stringify({ type: "connected" }));
    await waitFor(() => client.meta.clients.length === 1, "connection");

    const upstream = new Promise((resolve) =>
      data.once("message", (chunk) => resolve(chunk.toString()))
    );
    local.write("to bridge");
    expect(await upstream).toBe("to bridge");

    const downstream = new Promise((resolve) =>
      local.once("data", (chunk) => resolve(chunk.toString()))
    );
    data.send(Buffer.from("to local"));
    expect(await downstream).toBe("to local");
    local.destroy();
  });

  // Known bug: http.Server#close waits for the upgraded sockets forever.
  test.failing("close() completes while a bridge is connected", async () => {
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
      await openWs("/data");
      expect(await result).toBe(false);
      expect(openMock).not.toHaveBeenCalled();
    });
  });
});
