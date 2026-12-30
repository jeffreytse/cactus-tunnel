import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

const createBridge = jest.fn();
jest.mock("../src/bridge", () => ({ createBridge }));

type Element = { innerHTML: string };

describe("bridge page script", () => {
  const globals = global as unknown as { window?: unknown; document?: unknown };
  let elements: Record<string, Element>;
  let bridgeMeta: { status: string; statics: { send: number; recv: number } };

  const load = (href: string, withElements = true) => {
    globals.window = { location: { href }, bridgeMeta };
    globals.document = {
      querySelector: (selector: string) =>
        withElements ? (elements[selector] ??= { innerHTML: "" }) : null,
    };
    jest.isolateModules(() => {
      require("../src/bundle");
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    createBridge.mockClear();
    elements = {};
    bridgeMeta = { status: "disconnected", statics: { send: 0, recv: 0 } };
  });

  afterEach(() => {
    jest.useRealTimers();
    delete globals.window;
    delete globals.document;
  });

  test("connects back to the port that served the page", () => {
    load("http://192.168.1.5:7900/");
    expect(createBridge).toHaveBeenCalledWith("ws://localhost:7900");
  });

  test("connects to the localUrl parameter when given", () => {
    load("http://bridge.test:7900/?localUrl=127.0.0.1:9000");
    expect(createBridge).toHaveBeenCalledWith("ws://127.0.0.1:9000");
  });

  test("shows status, totals and per-second speeds", () => {
    load("http://localhost:7900/");
    bridgeMeta.status = "connected";
    bridgeMeta.statics = { send: 2048, recv: 1024 };
    jest.advanceTimersByTime(1000);

    expect(elements[".tunnel-status .value"].innerHTML).toBe("connected");
    expect(elements[".tunnel-send .value"].innerHTML).toBe("2 KB");
    expect(elements[".tunnel-send-speed"].innerHTML).toBe("2 KB");
    expect(elements[".tunnel-recv .value"].innerHTML).toBe("1 KB");
    expect(elements[".tunnel-recv-speed"].innerHTML).toBe("1 KB");

    // idle: totals stay, speeds drop to zero
    jest.advanceTimersByTime(1000);
    expect(elements[".tunnel-send .value"].innerHTML).toBe("2 KB");
    expect(elements[".tunnel-send-speed"].innerHTML).toBe("0 Bytes");
    expect(elements[".tunnel-recv-speed"].innerHTML).toBe("0 Bytes");
  });

  test("never shows a negative speed when the counters reset", () => {
    load("http://localhost:7900/");
    bridgeMeta.statics = { send: 4096, recv: 4096 };
    jest.advanceTimersByTime(1000);
    bridgeMeta.statics = { send: 1024, recv: 1024 };
    jest.advanceTimersByTime(1000);

    expect(elements[".tunnel-send .value"].innerHTML).toBe("1 KB");
    expect(elements[".tunnel-send-speed"].innerHTML).toBe("0 Bytes");
    expect(elements[".tunnel-recv-speed"].innerHTML).toBe("0 Bytes");
  });

  test("tolerates a page without the metric elements", () => {
    load("http://localhost:7900/", false);
    expect(() => jest.advanceTimersByTime(2000)).not.toThrow();
  });
});
