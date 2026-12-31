import { describe, expect, test } from "@jest/globals";
import { IncomingMessage } from "http";
import { hostname } from "os";
import { isOwnPage } from "../src/origin";

const check = (origin?: string, host?: string, ownName?: string) =>
  isOwnPage({ headers: { origin, host } } as IncomingMessage, ownName);
const machine = hostname().toLowerCase();

describe("origin of a WebSocket", () => {
  test.each([
    ["http://localhost:7900", "localhost:7900"],
    ["http://127.0.0.1:7900", "127.0.0.1:7900"],
    ["http://192.168.1.5:7900", "192.168.1.5:7900"],
    ["http://[::1]:7900", "[::1]:7900"],
    ["http://localhost", "localhost:80"],
    [`http://${machine}:7900`, `${machine}:7900`],
  ])("accepts the page at %s", (origin, host) => {
    expect(check(origin, host)).toBe(true);
  });

  test("accepts the hostname that the bridge was given", () => {
    const host = "bridge.lan:7900";
    expect(check(`http://${host}`, host, "Bridge.lan")).toBe(true);
    expect(check(`http://${host}`, host)).toBe(false);
  });

  test("accepts programs, which send no origin", () => {
    expect(check(undefined, "localhost:7900")).toBe(true);
  });

  test.each([
    ["another website", "https://evil.test", "localhost:7900"],
    ["another local port", "http://localhost:3000", "localhost:7900"],
    ["a sandboxed page or a file", "null", "localhost:7900"],
    ["a name that resolves to here", "http://evil.test:7900", "evil.test:7900"],
    ["a name like an address", "http://127.0.0.1.evil.test", "127.0.0.1.evil.test"],
    ["an empty origin", "", "localhost:7900"],
    ["a missing host", "http://localhost:7900", undefined],
  ])("refuses %s", (_, origin, host) => {
    expect(check(origin, host)).toBe(false);
  });
});
