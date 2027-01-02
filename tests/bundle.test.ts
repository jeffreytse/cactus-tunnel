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

type Element = { innerHTML: string; replaceChildren: () => void };

describe("bridge page script", () => {
  const globals = global as unknown as { window?: unknown; document?: unknown };
  let elements: Record<string, Element>;
  let bridgeMeta: { status: string; statics: { send: number; recv: number } };

  const load = (href: string, withElements = true) => {
    globals.window = { location: new URL(href), bridgeMeta };
    globals.document = {
      querySelector: (selector: string) =>
        withElements ? (elements[selector] ??= {
              innerHTML: "",
              replaceChildren: () => undefined,
            }) : null,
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

  test.each(["http://localhost:7900/", "http://192.168.1.5:7900/"])(
    "connects back to the client that served %s",
    (href) => {
      load(href);
      expect(createBridge).toHaveBeenCalledWith(`ws://${new URL(href).host}`);
    }
  );

  test.each(["https://192.168.1.5/", "https://192.168.1.5:8443/"])(
    "connects back encrypted to the client behind %s",
    (href) => {
      load(href);
      expect(createBridge).toHaveBeenCalledWith(`wss://${new URL(href).host}`);
    }
  );

  test("ignores addresses in the URL", () => {
    load("http://localhost:7900/?localUrl=evil.test:9000");
    expect(createBridge).toHaveBeenCalledWith("ws://localhost:7900");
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
