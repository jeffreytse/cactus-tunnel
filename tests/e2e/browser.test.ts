import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";
import { randomBytes } from "crypto";
import puppeteer, { Browser, Page } from "puppeteer";
import pkg from "../../package.json";
import Client from "../../src/client";
import Server from "../../src/server";
import { sleep } from "../../src/utils";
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

// Chrome uses WebSocketStream. Other browsers don't have it.
describe.each([
  ["with WebSocketStream", true],
  ["without WebSocketStream", false],
])("bridge page in a real browser %s", (_, hasSocketStream) => {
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
    if (!hasSocketStream) {
      await page.evaluateOnNewDocument(() => {
        delete (globalThis as { WebSocketStream?: unknown }).WebSocketStream;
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

  test("shows the version and waits for connections", async () => {
    expect(await text(".version-badge")).toBe(`v${pkg.version}`);
    expect(await page.evaluate(() => "WebSocketStream" in window)).toBe(
      hasSocketStream
    );
    await waitForText(".tunnel-status .value", "waiting");
    expect(await text("#conn-uptime")).toBe("—");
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

  test("makes connections wait when the browser is out of sockets", async () => {
    const open = async () => {
      const socket = await connect(clientPort(client));
      await roundTrip(socket, Buffer.from("ping"));
      return socket;
    };
    const first = await Promise.all(Array.from({ length: 120 }, open));
    let served = false;
    const extra = open().then((socket) => {
      served = true;
      return socket;
    });
    await sleep(500);
    expect(served).toBe(false);
    first.forEach((socket) => socket.destroy());
    (await extra).destroy();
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
