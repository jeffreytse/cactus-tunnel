import { afterEach, describe, expect, test } from "@jest/globals";
import { ChildProcess, spawn, spawnSync } from "child_process";
import { randomBytes } from "crypto";
import path from "path";
import WebSocket from "ws";
import pkg from "../../package.json";
import { sleep } from "../../src/utils";
import {
  connect,
  getFreePort,
  HOST,
  roundTrip,
  startTarget,
  TcpTarget,
  waitFor,
} from "../helpers";

const CLI = path.join(__dirname, "../../bin/cactus-tunnel.js");

const exec = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

describe("command line", () => {
  let children: ChildProcess[] = [];
  let target: TcpTarget | undefined;

  const start = (...args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: "ignore" });
    children.push(child);
    return child;
  };

  const waitForPort = (port: number) =>
    waitFor(async () => {
      try {
        (await connect(port)).destroy();
        return true;
      } catch {
        return false;
      }
    }, `port ${port}`);

  afterEach(async () => {
    await Promise.all(
      children.map((child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        return exited;
      })
    );
    children = [];
    await target?.close();
    target = undefined;
  });

  test("prints the version", () => {
    const result = exec("--version");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(pkg.version);
  });

  test("lists the commands in the help", () => {
    const result = exec("help");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("client [options] <server> <target>");
    expect(result.stdout).toContain("server [options]");
  });

  test.each(["client", "server"])("%s help does not reveal the secret", (name) => {
    const { stdout } = spawnSync(process.execPath, [CLI, "help", name], {
      encoding: "utf8",
      env: { ...process.env, CT_SECRET: "do-not-show" },
    });
    expect(stdout).toContain("--secret");
    expect(stdout).not.toContain("do-not-show");
  });

  test("refuses a proxy that it can't use, without showing its password", () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [CLI, "client", "wss://tunnel.test", "ssh.test:22"],
      {
        encoding: "utf8",
        env: { PATH: process.env.PATH, ALL_PROXY: "socks5://me:pass@p.test" },
      }
    );
    expect(status).toBe(1);
    expect(stderr).toMatch(/socks5:\/\/ proxy is not supported/);
    expect(stderr).not.toContain("pass@");
  });

  test.each([
    [
      "a proxy in bridge mode",
      ["client", "wss://tunnel.test", "ssh.test:22", "-b", "--proxy", "p.test"],
      "--proxy is for direct mode",
    ],
    [
      "an unknown protocol",
      ["client", "wss://tunnel.test", "ssh.test:22", "--protocol", "quic"],
      "Allowed choices are auto, websocket, http.",
    ],
    ["a port that is not a number", ["server", "-p", "abc"], "Not a number."],
    ["a missing target", ["client", "ws://a"], "missing required argument"],
    ["an empty secret", ["server", "-s", ""], "It must not be empty."],
    ["an unknown command", ["nope"], "unknown command"],
  ])("fails on %s", (_, args, message) => {
    const result = exec(...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });

  test("tunnels data between separate client and server processes", async () => {
    target = await startTarget();
    const serverPort = await getFreePort();
    const localPort = await getFreePort();
    start("server", "-p", `${serverPort}`, "-h", HOST);
    start(
      "client",
      `ws://${HOST}:${serverPort}`,
      `${HOST}:${target.port}`,
      "-p",
      `${localPort}`
    );
    await waitForPort(serverPort);
    await waitForPort(localPort);

    const payload = randomBytes(1024 * 1024);
    const socket = await connect(localPort);
    const echoed = await roundTrip(socket, payload);
    expect(echoed.equals(payload)).toBe(true);
    socket.destroy();
  });

  describe("bridge mode resilience", () => {
    const startBridge = async () => {
      const localPort = await getFreePort();
      const bridgePort = await getFreePort();
      const child = start(
        ...["client", "ws://127.0.0.1:1", "a:1", "-b", "--no-browser"],
        ...["-p", `${localPort}`, "-bp", `${bridgePort}`, "-bh", HOST]
      );
      await waitForPort(bridgePort);
      return { child, localPort, bridgePort };
    };

    test("survives a malformed ctrl message", async () => {
      const { child, bridgePort } = await startBridge();
      const ws = new WebSocket(`ws://${HOST}:${bridgePort}/ctrl`);
      ws.on("error", () => undefined);
      ws.on("open", () => ws.send("not json"));
      await sleep(1000);
      ws.terminate();
      expect(child.exitCode).toBeNull();
    });

    test("survives a connection reset while waiting", async () => {
      const { child, localPort } = await startBridge();
      const socket = await connect(localPort);
      await sleep(200);
      socket.resetAndDestroy();
      await sleep(800);
      expect(child.exitCode).toBeNull();
    });
  });
});
