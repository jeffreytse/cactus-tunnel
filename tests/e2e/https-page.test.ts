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
    args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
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

test("relays through a bridge page that is served over https", async () => {
  const page = await browser.newPage();
  await page.goto(`https://${HOST}:${portOf(proxy)}`);
  await waitFor(() => client.isBridgeOpened(), "bridge");

  const payload = randomBytes(1024 * 1024);
  const socket = await connect(clientPort(client));
  const echoed = await roundTrip(socket, payload);
  expect(echoed.equals(payload)).toBe(true);
  socket.destroy();
});
