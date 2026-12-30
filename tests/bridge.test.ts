import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";
import { randomBytes } from "crypto";
import { createBridge, CustomWindow } from "../src/bridge";
import Client from "../src/client";
import Server from "../src/server";
import { sleep } from "../src/utils";
import {
  bridgePort,
  clientPort,
  connect,
  portOf,
  roundTrip,
  startClient,
  startServer,
  startTarget,
  stop,
  TcpTarget,
  waitFor,
} from "./helpers";

// Runs the browser bridge code in Node, over real sockets. The same code is
// exercised in a real browser by e2e/browser.test.ts.
describe("browser side of the bridge", () => {
  const alert = jest.fn();
  const fakeWindow = { alert } as unknown as CustomWindow;
  const globals = global as unknown as { window?: unknown; alert?: unknown };

  let target: TcpTarget;
  let server: Server;
  let client: Client;

  beforeAll(async () => {
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    globals.window = fakeWindow;
    globals.alert = alert;
    target = await startTarget();
    server = await startServer();
    client = await startClient(
      portOf((server.app as NonNullable<Server["app"]>).server),
      target.port,
      true
    );
  });

  afterAll(async () => {
    // the bridge polls forever: swallow its next poll to end the chain
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    const { setTimeout: realSetTimeout } =
      jest.requireActual<typeof import("timers")>("timers");
    await new Promise<void>((resolve) => {
      realSetTimeout(() => resolve(), 700);
    });
    jest.useRealTimers();
    client.meta.bridge.ctrl?.terminate();
    client.meta.bridge.data?.terminate();
    await stop(client);
    await target.close();
    await stop(server);
    // let the bridge log its disconnects before the environment goes away
    await sleep(200);
  });

  test("alerts and does nothing without WebSocket support", () => {
    createBridge("ws://127.0.0.1:1");
    expect(alert).toHaveBeenCalledWith("Browser doesn't support WebSocket!");
    expect(fakeWindow.bridgeMeta).toBeUndefined();
  });

  test("connects both tunnels and publishes its status", async () => {
    Object.assign(fakeWindow, { WebSocket: true });
    // a wildcard address must be rewritten to a reachable one
    createBridge(`ws://0.0.0.0:${bridgePort(client)}`);
    expect(fakeWindow.bridgeMeta).toEqual({
      status: "disconnected",
      statics: { send: 0, recv: 0 },
    });

    await waitFor(() => client.isBridgeOpened(), "bridge");
    await waitFor(() => fakeWindow.bridgeMeta.status === "waiting", "status");
  });

  test("relays data and counts it", async () => {
    const payload = randomBytes(256 * 1024);
    const socket = await connect(clientPort(client));
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);

    await waitFor(
      () => fakeWindow.bridgeMeta.status === "connected",
      "connected status"
    );
    await waitFor(
      () => fakeWindow.bridgeMeta.statics.recv === payload.length,
      "recv counter"
    );
    expect(fakeWindow.bridgeMeta.statics.send).toBe(payload.length);
    socket.destroy();
    await waitFor(() => target.sockets.size === 0, "target disconnect");
  });

  test("reconnects and serves the next connection, keeping the totals", async () => {
    const before = fakeWindow.bridgeMeta.statics.recv;
    const payload = Buffer.from("second connection");
    await waitFor(
      () => client.meta.bridge.status === "waiting",
      "bridge to reconnect"
    );
    const socket = await connect(clientPort(client));
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);
    await waitFor(
      () => fakeWindow.bridgeMeta.statics.recv === before + payload.length,
      "recv counter"
    );
    socket.destroy();
  });

  test("reconnects after losing the client", async () => {
    await waitFor(() => client.meta.bridge.status === "waiting", "reconnect");
    const lost = client.meta.bridge.ctrl;
    lost?.terminate();
    await waitFor(
      () => client.isBridgeOpened() && client.meta.bridge.ctrl !== lost,
      "new ctrl tunnel"
    );
  });
});
