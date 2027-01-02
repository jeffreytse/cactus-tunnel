import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { randomBytes } from "crypto";
import net from "net";
import tls from "tls";
import type { Browser } from "puppeteer";
import Client from "../../src/client";
import Server from "../../src/server";
import puppeteer from "../browser";
import { cert, key } from "../certificate";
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
} from "../helpers";

jest.setTimeout(60000);

const NAME = "tunnel.test";

let target: TcpTarget;
let server: Server;
let client: Client;
let proxy: tls.Server;
let browser: Browser;
const sockets = new Set<net.Socket>();

beforeAll(async () => {
  target = await startTarget();
  server = await startServer();
  client = await startClient(
    portOf((server.app as NonNullable<Server["app"]>).server),
    target.port,
    true
  );
  // stands for a reverse proxy that adds TLS to the bridge page
  proxy = tls.createServer({ key, cert }, (socket) => {
    const onward = net.connect(bridgePort(client), HOST);
    [socket, onward].forEach((end) => {
      sockets.add(end);
      end.on("close", () => sockets.delete(end));
    });
    socket.on("error", () => onward.destroy());
    onward.on("error", () => socket.destroy());
    socket.pipe(onward).pipe(socket);
  });
  await new Promise<void>((resolve) => proxy.listen(0, HOST, resolve));
  browser = await puppeteer.launch({
    headless: true,
    acceptInsecureCerts: true,
    args: [
      `--host-resolver-rules=MAP ${NAME} ${HOST}`,
      ...(process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : []),
    ],
  });
});

afterAll(async () => {
  await browser?.close();
  sockets.forEach((socket) => socket.destroy());
  await new Promise((resolve) => proxy.close(resolve));
  await stop(client);
  await target.close();
  await stop(server);
});

test.each([
  ["an address", HOST],
  ["the name of its public origin", NAME],
])("relays through a page served over https under %s", async (_, name) => {
  const url = `https://${name}:${portOf(proxy)}`;
  Object.assign(client.options.bridge ?? {}, {
    origin: name === NAME ? url : undefined,
  });
  const page = await browser.newPage();
  await page.goto(url);
  await waitFor(() => client.isBridgeOpened(), "bridge");

  const payload = randomBytes(1024 * 1024);
  const socket = await connect(clientPort(client));
  const echoed = await roundTrip(socket, payload);
  expect(echoed.equals(payload)).toBe(true);
  socket.destroy();
  await page.close();
  await waitFor(() => !client.isBridgeOpened(), "the bridge to close");
});

test("refuses a page under a name that it wasn't given", async () => {
  Object.assign(client.options.bridge ?? {}, { origin: "https://other.test" });
  const page = await browser.newPage();
  const answer = page.waitForResponse((res) => res.url().endsWith("/server"));
  await page.goto(`https://${NAME}:${portOf(proxy)}`);
  expect((await answer).status()).toBe(403);
  expect(client.isBridgeOpened()).toBe(false);
  await page.close();
});
