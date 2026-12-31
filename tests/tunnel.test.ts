import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { randomBytes } from "crypto";
import Client from "../src/client";
import Server from "../src/server";
import { sleep } from "../src/utils";
import {
  clientPort,
  connect,
  getFreePort,
  roundTrip,
  startClient,
  startServer,
  startTarget,
  stop,
  TcpTarget,
  waitFor,
  waitForClose,
} from "./helpers";

describe("direct tunnel behavior", () => {
  let target: TcpTarget;
  let server: Server;
  let client: Client;

  const serverPort = () =>
    (server.app?.server.address() as { port: number }).port;

  beforeEach(async () => {
    target = await startTarget();
    server = await startServer();
    client = await startClient(serverPort(), target.port);
  });

  afterEach(async () => {
    await stop(client);
    await target.close();
    await stop(server);
  });

  test("carries binary data in both directions unchanged", async () => {
    const socket = await connect(clientPort(client));
    const payload = randomBytes(4 * 1024 * 1024);
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);
    socket.destroy();
  });

  test("keeps concurrent connections isolated", async () => {
    const payloads = Array.from({ length: 10 }, () => randomBytes(64 * 1024));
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

  test("delivers data when the target speaks first", async () => {
    const banner = await startTarget((socket) => socket.write("SSH-2.0-test"));
    const bannerClient = await startClient(serverPort(), banner.port);
    try {
      const socket = await connect(clientPort(bannerClient));
      const data = await new Promise((resolve) => socket.once("data", resolve));
      expect(String(data)).toBe("SSH-2.0-test");
      socket.destroy();
    } finally {
      await stop(bannerClient);
      await banner.close();
    }
  });

  test("closes the target connection when the local side disconnects", async () => {
    const socket = await connect(clientPort(client));
    await roundTrip(socket, Buffer.from("ping"));
    expect(target.sockets.size).toBe(1);

    socket.destroy();

    await waitFor(() => target.sockets.size === 0, "target disconnect");
    await waitFor(() => client.meta.clients.length === 0, "client cleanup");
  });

  test("closes the local connection when the target disconnects", async () => {
    const socket = await connect(clientPort(client));
    await roundTrip(socket, Buffer.from("ping"));

    target.sockets.forEach((s) => s.destroy());

    await waitForClose(socket);
    expect(socket.destroyed).toBe(true);
  });

  test("closes the local connection when the target refuses, then recovers", async () => {
    const refusing = await startClient(serverPort(), await getFreePort());
    try {
      await waitForClose(await connect(clientPort(refusing)));
    } finally {
      await stop(refusing);
    }

    const socket = await connect(clientPort(client));
    expect(String(await roundTrip(socket, Buffer.from("ok")))).toBe("ok");
    socket.destroy();
  });

  test("closes the local connection when the tunnel server is unreachable", async () => {
    const orphan = await startClient(await getFreePort(), target.port);
    try {
      await waitForClose(await connect(clientPort(orphan)));
      await waitFor(() => orphan.meta.clients.length === 0, "client cleanup");
    } finally {
      await stop(orphan);
    }
  });

  test("closing the client disconnects active connections", async () => {
    const temporary = await startClient(serverPort(), target.port);
    const socket = await connect(clientPort(temporary));
    await roundTrip(socket, Buffer.from("ping"));

    const closed = waitForClose(socket);
    await stop(temporary);
    await closed;

    expect(temporary.meta.tcpServer).toBeNull();
    expect(temporary.meta.clients).toEqual([]);
  });

  test("holds back a fast target while the local side doesn't read", async () => {
    let sent = 0;
    const chunk = Buffer.alloc(64 * 1024);
    const flood = await startTarget((socket) => {
      const write = () => {
        let more = true;
        while (more && !socket.destroyed) {
          more = socket.write(chunk);
          sent += chunk.length;
        }
      };
      socket.on("drain", write);
      write();
    });
    const flooded = await startClient(serverPort(), flood.port);
    const socket = await connect(clientPort(flooded));
    try {
      socket.pause();
      await waitFor(async () => {
        const before = sent;
        await sleep(500);
        return sent > 0 && sent === before;
      }, "target to be held back");
      // what the buffers of the system and the tunnel take
      expect(sent).toBeLessThan(100 * 1024 * 1024);
      socket.destroy();
      await waitFor(() => flood.sockets.size === 0, "target disconnect");
    } finally {
      // closing the client waits for its connections to be read
      socket.destroy();
      await stop(flooded);
      await flood.close();
    }
  });

  test("delivers everything to a slow reader after the target hangs up", async () => {
    const payload = randomBytes(8 * 1024 * 1024);
    const download = await startTarget((socket) => socket.end(payload));
    const downloader = await startClient(serverPort(), download.port);
    try {
      const socket = await connect(clientPort(downloader));
      const chunks: Buffer[] = [];
      socket.pause();
      await sleep(500);
      socket.on("data", (chunk) => {
        chunks.push(chunk);
        socket.pause();
        setTimeout(() => socket.resume(), 1);
      });
      socket.resume();
      await new Promise((resolve) => socket.once("close", resolve));
      expect(Buffer.concat(chunks).equals(payload)).toBe(true);
    } finally {
      await stop(downloader);
      await download.close();
    }
  });

  test("creating a new proxy server replaces the previous one", async () => {
    const oldPort = clientPort(client);
    await new Promise<void>((resolve) => {
      client.createProxyServer({
        port: 0,
        hostname: "127.0.0.1",
        callback: () => resolve(),
      });
    });

    await expect(connect(oldPort)).rejects.toThrow("ECONNREFUSED");
    const socket = await connect(clientPort(client));
    expect(String(await roundTrip(socket, Buffer.from("new")))).toBe("new");
    socket.destroy();
  });
});
