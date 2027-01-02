import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

const autoOpenBridge = jest.fn();
const Client = jest.fn<(options: unknown) => unknown>(() => ({
  autoOpenBridge,
}));
const Server = jest.fn<(options: unknown) => unknown>();
jest.mock("../src/", () => ({
  __esModule: true,
  default: { Client, Server },
}));

const SERVER = "ws://tunnel.test:7800";
const TARGET = "ssh.test:22";

describe("command line options", () => {
  const argv = process.argv;
  const environment = process.env;
  let info: jest.SpiedFunction<typeof console.info>;

  const run = (...args: string[]) => {
    process.argv = ["node", "cactus-tunnel", ...args];
    jest.isolateModules(() => {
      require("../bin/cactus-tunnel");
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = Object.fromEntries(
      Object.entries(environment).filter(([name]) => !/_proxy$/i.test(name))
    );
    info = jest.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.argv = argv;
    process.env = environment;
    info.mockRestore();
  });

  test("client defaults to a silent direct tunnel", () => {
    run("client", SERVER, TARGET);
    expect(Client).toHaveBeenCalledWith({
      listen: { port: 7700, hostname: "127.0.0.1" },
      bridge: undefined,
      server: SERVER,
      target: TARGET,
      proxy: expect.any(Function),
      protocol: "auto",
      logger: { silent: true },
      onProtocol: expect.any(Function),
      onProblem: expect.any(Function),
    });
    expect(autoOpenBridge).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(
      "client listening at: tcp://127.0.0.1:7700"
    );
  });

  test("client accepts custom listen options and verbose output", () => {
    run("client", SERVER, TARGET, "-p", "1234", "-h", "0.0.0.0", "-v");
    expect(Client).toHaveBeenCalledWith(
      expect.objectContaining({
        listen: { port: 1234, hostname: "0.0.0.0" },
        logger: { silent: false },
      })
    );
  });

  test("client prints why connections fail, once", () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    run("client", SERVER, TARGET);
    run("client", SERVER, TARGET, "-v");
    const [quiet, verbose] = Client.mock.calls.map(
      ([options]) => options as { onProblem?: (message: string) => void }
    );
    quiet.onProblem?.("no way");
    expect(error.mock.calls).toEqual([["cactus-tunnel: no way"]]);
    expect(verbose.onProblem).toBeUndefined();
    error.mockRestore();
  });

  test("bridge mode opens the browser at the bridge url", () => {
    run("client", SERVER, TARGET, "-b", "-bp", "8000", "-bh", "127.0.0.1");
    expect(Client).toHaveBeenCalledWith(
      expect.objectContaining({
        bridge: { port: 8000, hostname: "127.0.0.1" },
      })
    );
    expect(autoOpenBridge).toHaveBeenCalledWith("http://127.0.0.1:8000");
  });

  test.each(["-nb", "--no-browser"])(
    "bridge mode with %s leaves the browser alone",
    (flag) => {
      run("client", SERVER, TARGET, "-b", flag);
      expect(Client).toHaveBeenCalledWith(
        expect.objectContaining({
          bridge: { port: 7900, hostname: "127.0.0.1" },
        })
      );
      expect(autoOpenBridge).not.toHaveBeenCalled();
    }
  );

  test.each([
    ["client", [SERVER, TARGET], Client],
    ["server", [], Server],
  ])("%s takes the secret from an option or CT_SECRET", (name, args, Class) => {
    const env = process.env;
    process.env = { ...env, CT_SECRET: "from env" };
    try {
      run(name, ...args);
      run(name, ...args, "-s", "from option");
    } finally {
      process.env = env;
    }
    expect(Class.mock.calls.map(([options]) => options)).toEqual([
      expect.objectContaining({ secret: "from env" }),
      expect.objectContaining({ secret: "from option" }),
    ]);
  });

  test("client takes the public origin from an option or CT_BRIDGE_ORIGIN", () => {
    const expectOrigin = (origin?: string) =>
      expect(Client).toHaveBeenLastCalledWith(
        expect.objectContaining({
          bridge: expect.objectContaining({ origin }),
        })
      );
    const option = ["--bridge-origin", "https://option.test/"];
    run("client", SERVER, TARGET, "-b", "-nb");
    expectOrigin(undefined);
    process.env.CT_BRIDGE_ORIGIN = "https://env.test";
    run("client", SERVER, TARGET, "-b", "-nb");
    expectOrigin("https://env.test");
    run("client", SERVER, TARGET, "-b", "-nb", ...option);
    expectOrigin("https://option.test");
    expect(info).toHaveBeenCalledWith(
      "bridge page served at: https://option.test"
    );
  });

  test("client takes the protocol from an option or CT_PROTOCOL", () => {
    process.env.CT_PROTOCOL = "http";
    run("client", SERVER, TARGET);
    run("client", SERVER, TARGET, "--protocol", "websocket");
    expect(Client.mock.calls.map(([options]) => options)).toEqual([
      expect.objectContaining({ protocol: "http" }),
      expect.objectContaining({ protocol: "websocket" }),
    ]);
  });

  test("client takes the proxy from an option or the environment", () => {
    process.env.HTTP_PROXY = "http://user:pass@env.test:3128";
    run("client", SERVER, TARGET);
    run("client", SERVER, TARGET, "--proxy", "option.test:8080");
    // the browser uses its own
    run("client", SERVER, TARGET, "-b", "-nb");
    const proxies = Client.mock.calls.map(
      ([options]) => (options as { proxy?: (server: string) => string }).proxy
    );
    expect(proxies.map((find) => find?.(SERVER))).toEqual(["http://user:pass@env.test:3128", "option.test:8080", undefined]);
    expect(info).toHaveBeenCalledWith("using the proxy: http://env.test:3128");
    expect(info).toHaveBeenCalledWith(
      "using the proxy: http://option.test:8080"
    );
  });

  test("server uses defaults", () => {
    run("server");
    expect(Server).toHaveBeenCalledWith({
      listen: { port: 7800, hostname: "0.0.0.0" },
      logger: { silent: true },
    });
  });

  test("server accepts custom options", () => {
    run("server", "--port", "80", "--hostname", "127.0.0.1", "--verbose");
    expect(Server).toHaveBeenCalledWith({
      listen: { port: 80, hostname: "127.0.0.1" },
      logger: { silent: false },
    });
    expect(info).toHaveBeenCalledWith(
      "server listening at: http://127.0.0.1:80"
    );
  });
});
