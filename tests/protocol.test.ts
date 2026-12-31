import { afterEach, describe, expect, test } from "@jest/globals";
import { randomBytes } from "crypto";
import http from "http";
import net from "net";
import Client from "../src/client";
import {
  AllFailed,
  Attempt,
  checkProtocol,
  FinalError,
  pickFirst,
  Protocol,
  ProtocolOption,
} from "../src/protocol";
import { openServerLink } from "../src/server-link";
import Server from "../src/server";
import {
  clientPort,
  connect,
  getFreePort,
  HOST,
  Middlebox,
  portOf,
  roundTrip,
  startMiddlebox,
  startServer,
  startTarget,
  stop,
  waitFor,
  waitForClose,
} from "./helpers";

describe("picking the connection that opens first", () => {
  const attempt = (result: string | Error, delay: number) => {
    const made = {
      isClosed: false,
      opened: new Promise<string>((resolve, reject) =>
        setTimeout(
          () => (result instanceof Error ? reject(result) : resolve(result)),
          delay
        )
      ),
      close: () => (made.isClosed = true),
    };
    return made;
  };

  /** Tells the result, and which attempts were made and closed. */
  const pick = async (
    preferred: ReturnType<typeof attempt>,
    makeOther: () => ReturnType<typeof attempt>
  ) => {
    let other: ReturnType<typeof attempt> | undefined;
    const open = () => (other = makeOther()) as Attempt<string>;
    const first = () => preferred as Attempt<string>;
    const result = await pickFirst<string>([first, open], 40).opened.catch(
      (err: Error) => err
    );
    // let the slower one finish
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { result, preferred: preferred.isClosed, other: other?.isClosed };
  };

  test("takes the preferred one, and doesn't try the other", async () => {
    expect(await pick(attempt("a", 1), () => attempt("b", 1))).toEqual({
      result: "a",
      preferred: false,
      other: undefined,
    });
  });

  test("takes the other one if the preferred one fails or hangs", async () => {
    const result = { result: "b", preferred: true, other: false };
    const failing = attempt(new Error("no"), 1);
    // (closing one that failed does nothing)
    expect(await pick(failing, () => attempt("b", 1))).toEqual(result);
    expect(await pick(attempt("a", 90), () => attempt("b", 1))).toEqual(result);
  });

  test("still takes the preferred one if it is late, but first", async () => {
    expect(await pick(attempt("a", 60), () => attempt("b", 60))).toEqual({
      result: "a",
      preferred: false,
      other: true,
    });
  });

  test("fails if both do, with both reasons", async () => {
    const { result } = await pick(attempt(new Error("a"), 60), () =>
      attempt(new Error("b"), 1)
    );
    expect(result).toBeInstanceOf(AllFailed);
    expect((result as AllFailed).message).toBe("a, b");
  });

  test("gives up where the other one can't help", async () => {
    const final = new FinalError("bad certificate");
    expect(await pick(attempt(final, 1), () => attempt("b", 1))).toEqual({
      result: final,
      preferred: true,
      other: undefined,
    });
  });

  test("can be given up, also by the time that it opens", async () => {
    const made = attempt("a", 20);
    const picked = pickFirst([() => made as Attempt<string>], 40);
    picked.close();
    await expect(picked.opened).rejects.toThrow("closed");
    expect(made.isClosed).toBe(true);
  });

  test("fails without any way, or with one that throws", async () => {
    await expect(pickFirst([], 1).opened).rejects.toThrow(AllFailed);
    const broken = () => {
      throw new Error("bad url");
    };
    await expect(pickFirst([broken], 1).opened).rejects.toThrow("bad url");
  });
});

describe("the protocol of the client", () => {
  const cleanups: (() => Promise<unknown>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  type Setup = Partial<Middlebox> & {
    protocol?: ProtocolOption;
    secret?: string;
    clientSecret?: string;
    proxy?: string;
    target?: number;
  };

  const start = async ({
    protocol,
    secret,
    clientSecret = secret,
    proxy,
    target: targetPort,
    ...behavior
  }: Setup = {}) => {
    const target = await startTarget();
    cleanups.push(target.close);
    const server = await startServer(secret);
    cleanups.push(() => stop(server));
    const { server: web } = server.app as NonNullable<Server["app"]>;
    const box = Object.assign(await startMiddlebox(portOf(web)), behavior);
    cleanups.push(box.close);
    const problems: string[] = [];
    const protocols: Protocol[] = [];
    const client = await new Promise<Client>((resolve) => {
      const created: Client = new Client({
        listen: { port: 0, hostname: HOST },
        server: `ws://${HOST}:${box.port}`,
        target: `${HOST}:${targetPort || target.port}`,
        protocol,
        secret: clientSecret,
        proxy,
        onProtocol: (name) => protocols.push(name),
        onProblem: (message) => problems.push(message),
        callback: () => resolve(created),
      });
    });
    cleanups.push(() => stop(client));
    return { client, box, problems, protocols, target, server };
  };

  const ping = async (client: Client) => {
    const socket = await connect(clientPort(client));
    expect(String(await roundTrip(socket, Buffer.from("ping")))).toBe("ping");
    return socket;
  };

  test("has to be a known one", () => {
    expect(() => checkProtocol("http")).not.toThrow();
    expect(() => checkProtocol("quic")).toThrow(/auto, websocket, http/);
  });

  test("is a WebSocket where that works", async () => {
    const { client, box, protocols } = await start();
    (await ping(client)).destroy();
    expect(protocols).toEqual(["websocket"]);
    expect(box.requests).toBe(0);
  });

  test.each(["refuse", "ignore"] as const)(
    "is plain HTTP on a network that would %s WebSockets",
    async (sockets) => {
      const { client, box, problems, protocols } = await start({
        sockets,
        secret: "s3cret",
      });
      (await ping(client)).destroy();
      expect(protocols).toEqual(["http"]);
      expect(problems).toEqual([]);

      // the next ones don't try a WebSocket first
      const before = Date.now();
      (await ping(client)).destroy();
      expect(Date.now() - before).toBeLessThan(1000);
      expect(box.upgrades).toBe(1);
    }
  );

  test("changes back once WebSockets work", async () => {
    const { client, box, protocols } = await start({ sockets: "refuse" });
    (await ping(client)).destroy();
    box.sockets = "pass";
    client.getChoice(client.options.server).recheckAt = 0;
    await waitFor(async () => {
      (await ping(client)).destroy();
      return protocols.length === 2;
    }, "the WebSocket");
    expect(protocols).toEqual(["http", "websocket"]);
  });

  test("can be set", async () => {
    const http = await start({ protocol: "http" });
    (await ping(http.client)).destroy();
    expect(http.box.upgrades).toBe(0);

    const socket = await start({ protocol: "websocket", sockets: "refuse" });
    await waitForClose(await connect(clientPort(socket.client)));
    expect(socket.box.requests).toBe(0);
    expect(socket.problems).toEqual([expect.stringMatching(/403$/)]);
  });

  test.each([
    ["any network", {}],
    ["one that holds answers back", { holdsBack: true }],
    ["one that loses requests and answers", { losesEvery: 5 }],
    ["one that does both", { holdsBack: true, losesEvery: 7 }],
  ])("plain HTTP carries everything over %s", async (_, behavior) => {
    const { client, target } = await start({
      protocol: "http",
      secret: "s3cret",
      ...behavior,
    });
    const payloads = Array.from({ length: 8 }, () => randomBytes(2 ** 20));
    const sockets = await Promise.all(
      payloads.map(() => connect(clientPort(client)))
    );
    const answers = await Promise.all(
      sockets.map((socket, i) => roundTrip(socket, payloads[i]))
    );
    answers.forEach((data, i) => expect(data.equals(payloads[i])).toBe(true));
    sockets.forEach((socket) => socket.destroy());
    await waitFor(() => target.sockets.size === 0, "the target to notice");
  }, 30000);

  test("plain HTTP goes on after the server was gone", async () => {
    const { client, server } = await start({ protocol: "http" });
    const socket = await ping(client);
    server.httpSessions.close();
    await waitForClose(socket);
    (await ping(client)).destroy();
  });

  test("plain HTTP goes to a proxy that connects nothing", async () => {
    const seen: string[] = [];
    const proxy = http.createServer((req, res) => {
      seen.push(`${req.headers["proxy-authorization"]}`);
      const { hostname, port, pathname, search } = new URL(`${req.url}`);
      const headers = { ...req.headers };
      delete headers["proxy-authorization"];
      const path = pathname + search;
      const onward = http
        .request({ hostname, port, path, method: req.method, headers })
        .on("response", (answer) => {
          res.writeHead(answer.statusCode || 0, answer.headers);
          res.flushHeaders();
          answer.on("error", () => res.destroy()).pipe(res);
        })
        .on("error", () => res.destroy());
      res.on("close", () => onward.destroy());
      req.pipe(onward);
    });
    proxy.on("connect", (_, socket) =>
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n")
    );
    await new Promise<void>((resolve) => proxy.listen(0, HOST, resolve));
    cleanups.push(async () => {
      proxy.closeAllConnections();
      await new Promise((resolve) => proxy.close(resolve));
    });
    const { client, protocols } = await start({
      proxy: `http://me:p%40ss@${HOST}:${portOf(proxy)}`,
    });
    (await ping(client)).destroy();
    expect(protocols).toEqual(["http"]);
    const login = Buffer.from("me:p@ss").toString("base64");
    expect(new Set(seen)).toEqual(new Set([`Basic ${login}`]));
  });

  test.each([
    ["a wrong secret", "wrong", /^refused by the tunnel server: wrong secret$/],
    ["no secret", undefined, /^refused by.*: the client has no secret$/],
  ])("tells about %s over plain HTTP", async (_, clientSecret, expected) => {
    const { client, problems } = await start({
      protocol: "http",
      secret: "right",
    });
    client.options.secret = clientSecret;
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([expect.stringMatching(expected)]);
  });

  test("tells about an unreachable target over plain HTTP", async () => {
    const { client, problems } = await start({
      protocol: "http",
      target: await getFreePort(),
    });
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([expect.stringMatching(/target.*ECONNREFUSED$/)]);
  });

  test("tells about both if neither works", async () => {
    const box = http.createServer((_, res) => res.writeHead(451).end());
    box.on("upgrade", (_, socket) => socket.end("HTTP/1.1 403 No\r\n\r\n"));
    await new Promise<void>((resolve) => box.listen(0, HOST, resolve));
    cleanups.push(() => new Promise((resolve) => box.close(resolve)));
    const { client, problems } = await start();
    client.options.server = `ws://${HOST}:${portOf(box)}`;
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([
      expect.stringMatching(/403\. Plain HTTP failed too: it answered 451.*Bridge/),
    ]);
  });

  test("doesn't try plain HTTP where nothing listens", async () => {
    const { client, problems } = await start();
    client.options.server = `ws://${HOST}:${await getFreePort()}`;
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toEqual([expect.stringMatching(/ECONNREFUSED[^P]*$/)]);
  });

  test("the browser picks one by itself", async () => {
    const { box } = await start();
    const url = `ws://${HOST}:${box.port}/tunnel?mux=1`;
    for (const [sockets, expected] of [
      ["pass", "websocket"],
      ["refuse", "http"],
    ] as const) {
      box.sockets = sockets;
      const link = openServerLink([{ url, protocol: "auto" }]);
      await link.opened;
      expect(link.getUsed()).toEqual({ index: 0, protocol: expected });
      expect(link.end.opened).toBe(true);
      link.close();
    }
  });
});

describe("several servers", () => {
  const cleanups: (() => Promise<unknown>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const start = async (count: number, extra: string[] = []) => {
    const target = await startTarget();
    cleanups.push(target.close);
    const boxes: Middlebox[] = [];
    for (let i = 0; i < count; i++) {
      const server = await startServer("s3cret");
      cleanups.push(() => stop(server));
      const { server: web } = server.app as NonNullable<Server["app"]>;
      boxes.push(await startMiddlebox(portOf(web)));
      cleanups.push(boxes[i].close);
    }
    const urls = [...extra, ...boxes.map(({ port }) => `ws://${HOST}:${port}`)];
    const used: string[] = [];
    const problems: string[] = [];
    const client = await new Promise<Client>((resolve) => {
      const created: Client = new Client({
        listen: { port: 0, hostname: HOST },
        server: urls.join(" , "),
        target: `${HOST}:${target.port}`,
        secret: "s3cret",
        onProtocol: (name, url) => used.push(`${name} ${url}`),
        onProblem: (message) => problems.push(message),
        callback: () => resolve(created),
      });
    });
    cleanups.push(() => stop(client));
    const ping = async () => {
      const socket = await connect(clientPort(client));
      expect(String(await roundTrip(socket, Buffer.from("ping")))).toBe("ping");
      return socket;
    };
    return { client, boxes, urls, used, problems, ping };
  };

  test("are tried in order, and the one that works is kept", async () => {
    const dead = `ws://${HOST}:${await getFreePort()}`;
    const { boxes, urls, used, problems, ping } = await start(2, [
      "not a url",
      dead,
    ]);
    (await ping()).destroy();
    (await ping()).destroy();
    expect(used).toEqual([`websocket ${urls[2]}`]);
    expect(problems).toEqual([]);
    expect(boxes[0].upgrades).toBe(2);
    expect(boxes[1].upgrades).toBe(0);
  });

  test("replace each other when one stops working", async () => {
    const { boxes, urls, used, ping } = await start(2);
    (await ping()).destroy();
    boxes[1].sockets = "refuse";
    await boxes[0].close();
    (await ping()).destroy();
    (await ping()).destroy();
    expect(used).toEqual([`websocket ${urls[0]}`, `http ${urls[1]}`]);
    // it remembers what works with each one
    expect(boxes[1].upgrades).toBe(1);
  });

  test("are not held up by one that never answers", async () => {
    const silent = net.createServer(() => undefined);
    const sockets = new Set<net.Socket>();
    silent.on("connection", (socket) => sockets.add(socket));
    await new Promise<void>((resolve) => silent.listen(0, HOST, resolve));
    cleanups.push(async () => {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolve) => silent.close(resolve));
    });
    const { ping, urls, used } = await start(1, [
      `ws://${HOST}:${portOf(silent)}`,
    ]);
    (await ping()).destroy();
    expect(used).toEqual([`websocket ${urls[1]}`]);
  });

  test("are all named if none works", async () => {
    const dead = [await getFreePort(), await getFreePort()].map(
      (port) => `ws://${HOST}:${port}`
    );
    const { client, problems } = await start(0, dead);
    await waitForClose(await connect(clientPort(client)));
    expect(problems).toHaveLength(1);
    dead.forEach((url) => expect(problems[0]).toContain(`at ${url}: `));
  });
});

describe("the server's side of plain HTTP", () => {
  let server: Server;

  afterEach(() => stop(server));

  const post = async (body: string, query = "?mux=1") => {
    const { port } = server.app?.server.address() as net.AddressInfo;
    const res = await fetch(`http://${HOST}:${port}/tunnel${query}`, {
      method: "POST",
      body,
    });
    return { status: res.status, body: await res.text() };
  };

  test("refuses what makes no sense, and ends the link", async () => {
    server = await startServer();
    expect((await post("nothing")).status).toBe(400);
    expect((await post("null\n")).status).toBe(410);
    expect((await post(`{}\n${"x".repeat(2 ** 20)}`)).status).toBe(413);
    // a target instead of a shared link
    expect((await post('{"type":"open"}\n', "?target=a:1")).status).toBe(403);
    expect((await post('{"type":"send","id":"x"}\n')).status).toBe(410);

    for (const message of [
      { type: "receive", from: 1e9 },
      { type: "receive", from: -1 },
      { type: "send", at: 1e9, got: 0 },
      { type: "send", at: "0", got: 0 },
      { type: "else" },
    ]) {
      const { id } = JSON.parse((await post('{"type":"open"}\n')).body);
      const send = () => post(`${JSON.stringify({ ...message, id })}\nx`);
      expect((await send()).status).toBe(400);
      expect((await send()).status).toBe(410);
    }
  });
});
