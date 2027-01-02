import { describe, expect, test } from "@jest/globals";
import { IncomingMessage } from "http";
import { hostname } from "os";
import { isOwnAddress, isOwnPage, parseOrigin } from "../src/origin";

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

  describe("with a public origin", () => {
    const own = "https://tunnel.test";
    const request = (origin?: string, host?: string) =>
      ({ headers: { origin, host } } as IncomingMessage);

    test.each([
      ["the name", "tunnel.test"],
      ["its own address", "127.0.0.1:7900"],
    ])("accepts it from a proxy that passes on %s", (_, host) => {
      expect(isOwnPage(request(own, host), "", own)).toBe(true);
      expect(isOwnAddress(request(own, host), "", own)).toBe(true);
      // browsers don't tell the origin when a page asks its own server
      expect(isOwnAddress(request(undefined, host), "", own)).toBe(true);
    });

    test.each([
      ["another website", "https://evil.test", "tunnel.test"],
      ["another website behind the proxy", "https://evil.test", "127.0.0.1:7900"],
      ["the page without encryption", "http://tunnel.test", "tunnel.test"],
      ["another port", "https://tunnel.test:8443", "tunnel.test"],
      ["a name that starts the same", "https://tunnel.test.evil.test", "tunnel.test"],
      ["a name that resolves to here", "https://evil.test", "evil.test"],
      ["a sandboxed page or a file", "null", "tunnel.test"],
    ])("refuses %s", (_, origin, host) => {
      expect(isOwnPage(request(origin, host), "", own)).toBe(false);
      expect(isOwnAddress(request(origin, host), "", own)).toBe(false);
    });

    test("refuses to answer under other names", () => {
      expect(isOwnAddress(request(undefined, "evil.test"), "", own)).toBe(false);
      expect(isOwnAddress(request(undefined, undefined), "", own)).toBe(false);
    });

    test("still accepts the page at its own address", () => {
      const host = "localhost:7900";
      expect(isOwnPage(request(`http://${host}`, host), "", own)).toBe(true);
    });
  });

  test.each([
    ["https://Tunnel.test", "https://tunnel.test"],
    ["https://tunnel.test:443/", "https://tunnel.test"],
    ["http://tunnel.test:8080", "http://tunnel.test:8080"],
    ["https://tunnel.test/path", null],
    ["https://user@tunnel.test", null],
    ["ftp://tunnel.test", null],
    ["tunnel.test", null],
    ["tunnel.test:443", null],
    ["", null],
  ])("takes the origin of %p", (address, origin) => {
    expect(parseOrigin(address)).toBe(origin);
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
