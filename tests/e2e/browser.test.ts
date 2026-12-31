import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";
import { randomBytes } from "crypto";
import http from "http";
import { Socket } from "net";
import type { Browser, Page } from "puppeteer";
import pkg from "../../package.json";
import Client from "../../src/client";
import Server from "../../src/server";
import puppeteer from "../browser";
import {
  bridgePort,
  clientPort,
  connect,
  getFreePort,
  portOf,
  roundTrip,
  startClient,
  startMiddlebox,
  startServer,
  startTarget,
  stop,
  TcpTarget,
  waitFor,
  waitForClose,
} from "../helpers";

jest.setTimeout(60000);

// The page relays by itself where it can't have workers.
describe.each([
  ["with workers", true, undefined, undefined],
  ["without workers", false, undefined, undefined],
  ["with a secret", true, "s3cret", undefined],
  ["over plain http", true, "s3cret", "http"],
] as const)("bridge page in a real browser %s", (_, hasWorkers, secret, protocol) => {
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
    server = await startServer(secret);
    client = await startClient(
      portOf((server.app as NonNullable<Server["app"]>).server),
      target.port,
      true,
      secret,
      protocol
    );
    browser = await puppeteer.launch({
      headless: true,
      args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
    });
    page = await browser.newPage();
    if (!hasWorkers) {
      await page.evaluateOnNewDocument(() => {
        delete (globalThis as { Worker?: unknown }).Worker;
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
    expect(page.workers().length > 0).toBe(hasWorkers);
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

  test("shows why connections fail, until one works", async () => {
    const isHidden = () =>
      page.$eval(".tunnel-problem", (el) => (el as HTMLElement).hidden);
    expect(await isHidden()).toBe(true);
    const { target: previous } = client.options;
    client.options.target = `127.0.0.1:${await getFreePort()}`;
    try {
      await waitForClose(await connect(clientPort(client)));
    } finally {
      client.options.target = previous;
    }
    await waitFor(async () => !(await isHidden()), "the problem");
    expect(await text(".tunnel-problem")).toMatch(/target.*ECONNREFUSED$/);

    const socket = await connect(clientPort(client));
    await roundTrip(socket, Buffer.from("hi"));
    await waitFor(isHidden, "the problem to go away");
    socket.destroy();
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

test("the bridge page tells when the browser can't reach the server", async () => {
  const problems: string[] = [];
  const serverPort = await getFreePort();
  const client = await new Promise<Client>((resolve) => {
    const created: Client = new Client({
      listen: { port: 0, hostname: "127.0.0.1" },
      bridge: { port: 0, hostname: "127.0.0.1" },
      server: `ws://127.0.0.1:${serverPort}`,
      target: "127.0.0.1:1",
      onProblem: (message) => problems.push(message),
      callback: () => resolve(created),
    });
  });
  const browser = await puppeteer.launch({
    headless: true,
    args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
  });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${bridgePort(client)}`);
    // it tries the server at once, so nobody has to connect first
    await page.waitForSelector(".tunnel-problem:not([hidden])");
    const shown = await page.$eval(".tunnel-problem", (el) => el.textContent);
    expect(shown).toContain(`can't reach the tunnel server at ws://127.0.0.1`);
    expect(problems).toEqual([shown]);
  } finally {
    await browser.close();
    await stop(client);
  }
});

test.each([
  ["refuses WebSockets", "refuse", false],
  ["ignores WebSockets", "ignore", false],
  ["refuses them and holds answers back", "refuse", true],
] as const)(
  "the browser changes to plain http if the network %s",
  async (_, sockets, holdsBack) => {
    const target = await startTarget();
    const server = await startServer("s3cret");
    const box = await startMiddlebox(
      portOf((server.app as NonNullable<Server["app"]>).server)
    );
    Object.assign(box, { sockets, holdsBack });
    const client = await startClient(box.port, target.port, true, "s3cret");
    const browser = await puppeteer.launch({
      headless: true,
      args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
    });
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${bridgePort(client)}`);
      const payload = randomBytes(1024 * 1024);
      const socket = await connect(clientPort(client));
      expect((await roundTrip(socket, payload)).equals(payload)).toBe(true);
      const [{ known }] = [...client.meta.choices.values()];
      expect(known).toBe("http");
      socket.destroy();
    } finally {
      await browser.close();
      await stop(client);
      await box.close();
      await stop(server);
      await target.close();
    }
  }
);

test("the bridge page uses the server that works, and checks each one", async () => {
  const target = await startTarget();
  const server = await startServer("s3cret");
  const serverPort = portOf((server.app as NonNullable<Server["app"]>).server);
  // a login page, a network that blocks WebSockets, and nothing at all
  const login = http.createServer((_, res) => res.end("please log in"));
  await new Promise<void>((resolve) => login.listen(0, "127.0.0.1", resolve));
  const box = await startMiddlebox(serverPort);
  Object.assign(box, { sockets: "refuse", holdsBack: true });
  const ports = [portOf(login), await getFreePort(), box.port, serverPort];
  const url = (port: number) => `ws://127.0.0.1:${port}`;

  const client = await startClient(1, target.port, true, "s3cret");
  client.options.server = ports.slice(0, 2).map(url).join(",");
  const browser = await puppeteer.launch({
    headless: true,
    args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
  });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${bridgePort(client)}`);
    await page.waitForSelector(".tunnel-check:not([hidden])");
    const problem = await page.$eval(".tunnel-problem", (el) => el.textContent);
    expect(problem).toContain(url(ports[0]));
    expect(problem).toContain(url(ports[1]));

    // the page asks again for the servers once it lost the client
    client.options.server = ports.map(url).join(",");
    client.meta.bridge.ctrl?.terminate();
    const known = `window.bridgeMeta.check().then((checks) => checks.length)`;
    await waitFor(
      async () => (await page.evaluate(known)) === ports.length,
      "the servers"
    );
    await page.click(".check-btn");
    await page.waitForSelector(".check-results li");
    const results = await page.$$eval(".check-results li", (items) =>
      items.map((item) => ({
        text: item.textContent,
        link: item.querySelector("a")?.href,
      }))
    );
    expect(results).toEqual([
      {
        text: expect.stringMatching(/something else answers.*log in/),
        link: `http://127.0.0.1:${ports[0]}/version`,
      },
      {
        text: expect.stringMatching(/nothing answers/),
        link: `http://127.0.0.1:${ports[1]}/version`,
      },
      {
        text: expect.stringMatching(/plain HTTP. WebSockets.*holds answers/),
        link: undefined,
      },
      {
        text: expect.stringMatching(/WebSockets and plain HTTP/),
        link: undefined,
      },
    ]);

    const socket = await connect(clientPort(client));
    await roundTrip(socket, Buffer.from("ping"));
    socket.destroy();
    expect(ports.slice(2).map(url)).toContain(client.meta.server);
    await page.waitForSelector(".tunnel-check", { hidden: true });
  } finally {
    await browser.close();
    await stop(client);
    await box.close();
    await new Promise((resolve) => login.close(resolve));
    await stop(server);
    await target.close();
  }
});
