import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";
import { randomBytes } from "crypto";
import { Socket } from "net";
import puppeteer, { Browser, Page } from "puppeteer";
import pkg from "../../package.json";
import Client from "../../src/client";
import Server from "../../src/server";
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
} from "../helpers";

jest.setTimeout(60000);

// Chrome relays in workers with WebSocketStream. Other browsers lack the latter.
describe.each([
  ["with workers and WebSocketStream", true],
  ["without workers and WebSocketStream", false],
])("bridge page in a real browser %s", (_, isModern) => {
  let target: TcpTarget;
  let server: Server;
  let client: Client;
  let browser: Browser;
  let page: Page;
  const pageErrors: unknown[] = [];

  const text = (selector: string) =>
    page.$eval(selector, (el) => el.textContent?.trim());
  const theme = () =>
    page.evaluate(() => document.documentElement.dataset.theme);
  const waitForText = (selector: string, expected: string) =>
    waitFor(
      async () => (await text(selector)) === expected,
      `${selector} to be "${expected}"`
    );

  beforeAll(async () => {
    target = await startTarget();
    server = await startServer();
    client = await startClient(
      portOf((server.app as NonNullable<Server["app"]>).server),
      target.port,
      true
    );
    browser = await puppeteer.launch({
      headless: true,
      args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
    });
    page = await browser.newPage();
    if (!isModern) {
      await page.evaluateOnNewDocument(() => {
        const scope = globalThis as Record<string, unknown>;
        delete scope.WebSocketStream;
        delete scope.Worker;
      });
    }
    page.on("pageerror", (err) => pageErrors.push(err));
    await page.goto(`http://127.0.0.1:${bridgePort(client)}`);
  });

  afterAll(async () => {
    await browser?.close();
    await stop(client);
    await target.close();
    await stop(server);
  });

  test("shows the version", async () => {
    expect(await text(".version-badge")).toBe(`v${pkg.version}`);
    expect(await page.evaluate(() => "WebSocketStream" in window)).toBe(
      isModern
    );
  });

  test("relays binary data and shows live metrics", async () => {
    const payload = randomBytes(1024 * 1024);
    const socket = await connect(clientPort(client));
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);

    await waitForText(".tunnel-status .value", "connected");
    await waitForText(".tunnel-send .value", "1 MB");
    await waitForText(".tunnel-recv .value", "1 MB");
    expect(await text("#conn-uptime")).toMatch(/^\d\d:\d\d$/);
    socket.destroy();
  });

  test("relays in workers where it can", () => {
    expect(page.workers().length > 0).toBe(isModern);
  });

  test("serves another connection after the first one ended", async () => {
    const payload = randomBytes(1024);
    const socket = await connect(clientPort(client));
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);
    socket.destroy();
  });

  test("keeps many concurrent connections apart", async () => {
    const payloads = Array.from({ length: 50 }, () => randomBytes(64 * 1024));
    const results = await Promise.all(
      payloads.map(async (payload) => {
        const socket = await connect(clientPort(client));
        const echoed = await roundTrip(socket, payload);
        socket.destroy();
        return echoed.equals(payload);
      })
    );
    expect(results).toEqual(payloads.map(() => true));
  });

  test("carries more connections than the browser has sockets", async () => {
    const sockets: Socket[] = [];
    while (sockets.length < 400) {
      const batch = Array.from({ length: 50 }, async () => {
        const socket = await connect(clientPort(client));
        await roundTrip(socket, Buffer.from("ping"));
        return socket;
      });
      sockets.push(...(await Promise.all(batch)));
    }
    expect(target.sockets.size).toBe(400);
    sockets.forEach((socket) => socket.destroy());
    await waitFor(() => target.sockets.size === 0, "target disconnects");
  });

  test("delivers everything when the target hangs up", async () => {
    const payload = randomBytes(8 * 1024 * 1024);
    const download = await startTarget((socket) => socket.end(payload));
    const { target: previous } = client.options;
    client.options.target = `127.0.0.1:${download.port}`;
    try {
      const socket = await connect(clientPort(client));
      const chunks: Buffer[] = [];
      socket.on("data", (chunk) => chunks.push(chunk));
      await new Promise((resolve) => socket.once("close", resolve));
      const received = Buffer.concat(chunks);
      expect(received.length).toBe(payload.length);
      expect(received.equals(payload)).toBe(true);
    } finally {
      client.options.target = previous;
      await download.close();
    }
  });

  test("reconnects after a page reload", async () => {
    const previous = client.meta.bridge.ctrl;
    await page.reload();
    await waitFor(
      () => client.isBridgeOpened() && client.meta.bridge.ctrl !== previous,
      "reconnect"
    );
    const socket = await connect(clientPort(client));
    expect(String(await roundTrip(socket, Buffer.from("hi")))).toBe("hi");
    socket.destroy();
  });

  test("cycles the theme and remembers it across reloads", async () => {
    expect(await theme()).toBe("auto");
    await page.click("#theme-toggle");
    expect(await theme()).toBe("dark");
    await page.click("#theme-toggle");
    expect(await theme()).toBe("light");

    await page.reload();
    expect(await theme()).toBe("light");

    await page.click("#theme-toggle");
    expect(await theme()).toBe("auto");
  });

  test("switches the chart time span", async () => {
    await page.click('.span-btn[data-span="1800"]');
    const active = await page.$$eval(".span-btn.active", (buttons) =>
      buttons.map((button) => button.textContent)
    );
    expect(active).toEqual(["30m"]);
  });

  test("raised no script errors", () => {
    expect(pageErrors).toEqual([]);
  });
});
