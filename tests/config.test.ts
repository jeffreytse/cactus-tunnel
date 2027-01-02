import { afterEach, describe, expect, jest, test } from "@jest/globals";

describe("config", () => {
  const env = process.env;

  const load = async (overrides: NodeJS.ProcessEnv) => {
    process.env = overrides;
    jest.resetModules();
    return (await import("../src/config")).default;
  };

  afterEach(() => {
    process.env = env;
  });

  test("has defaults", async () => {
    expect(await load({})).toEqual({
      protocol: "auto",
      client: { port: 7700, hostname: "127.0.0.1" },
      server: { port: 7800, hostname: "0.0.0.0" },
      bridge: { port: 7900, hostname: "127.0.0.1" },
    });
  });

  test("can be overridden by environment variables", async () => {
    expect(
      await load({
        CT_SECRET: "s3cret",
        CT_PROTOCOL: "http",
        CT_CLIENT_PORT: "1",
        CT_CLIENT_HOSTNAME: "client.test",
        CT_SERVER_PORT: "2",
        CT_SERVER_HOSTNAME: "server.test",
        CT_BRIDGE_PORT: "3",
        CT_BRIDGE_HOSTNAME: "bridge.test",
        CT_BRIDGE_ORIGIN: "https://tunnel.test",
      })
    ).toEqual({
      secret: "s3cret",
      protocol: "http",
      client: { port: 1, hostname: "client.test" },
      server: { port: 2, hostname: "server.test" },
      bridge: {
        port: 3,
        hostname: "bridge.test",
        origin: "https://tunnel.test",
      },
    });
  });
});
