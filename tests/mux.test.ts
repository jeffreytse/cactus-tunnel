import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { randomBytes } from "crypto";
import { Duplex } from "stream";
import { MuxPool } from "../src/mux-pool";
import { MuxOptions, MuxSession } from "../src/mux";
import { sleep } from "../src/utils";
import { waitFor } from "./helpers";

const MB = 1024 * 1024;

/** Two streams, each of which reads what is written to the other. */
const createLink = (chunkSize = Infinity): [Duplex, Duplex] => {
  const ends: Duplex[] = [];
  const create = (peer: number) =>
    new Duplex({
      read: () => undefined,
      write: (chunk: Buffer, _, callback) => {
        for (let i = 0; i < chunk.length; i += chunkSize) {
          ends[peer].push(chunk.subarray(i, i + chunkSize));
        }
        setImmediate(callback);
      },
      final: (callback) => {
        ends[peer].push(null);
        callback();
      },
      destroy: (err, callback) => {
        setImmediate(() => ends[peer].destroy());
        callback(err);
      },
    });
  ends.push(create(1), create(0));
  return [ends[0], ends[1]];
};

const collect = async (stream: Duplex) => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
};

const frame = (type: number, id: number, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(9);
  header.writeUInt8(type, 0);
  header.writeUInt32BE(id, 1);
  header.writeUInt32BE(payload.length, 5);
  return Buffer.concat([header, payload]);
};

describe("multiplexer", () => {
  const sessions: MuxSession[] = [];
  const track = (link: Duplex, options: MuxOptions) => {
    const session = new MuxSession(link, options);
    sessions.push(session);
    return session;
  };

  afterEach(() => {
    jest.useRealTimers();
    sessions.splice(0).forEach((session) => session.close());
  });

  const connect = async (
    onStream: NonNullable<MuxOptions["onStream"]>,
    chunkSize?: number
  ) => {
    const [near, far] = createLink(chunkSize);
    const ready = new Promise<void>((resolve) => {
      track(near, { onReady: resolve });
    });
    const server = track(far, { onStream });
    await ready;
    return { client: sessions[sessions.length - 2], server, near };
  };

  const echo = (stream: Duplex) => stream.pipe(stream);

  // 7 bytes split even the headers
  test.each([Infinity, 1000, 7])(
    "keeps the streams of a link apart, in pieces of %d bytes",
    async (chunkSize) => {
      const { client } = await connect(echo, chunkSize);
      const payloads = Array.from({ length: 20 }, () => randomBytes(100000));
      const echoed = await Promise.all(
        payloads.map((payload) => {
          const stream = client.open("a:1");
          stream.end(payload);
          return collect(stream);
        })
      );
      expect(echoed.map((data, i) => data.equals(payloads[i]))).toEqual(
        payloads.map(() => true)
      );
      await waitFor(() => client.size === 0, "streams to end");
    }
  );

  test("passes on the target, and carries more than a window", async () => {
    let target = "";
    const { client } = await connect((stream, name) => {
      target = name;
      echo(stream);
    });
    const payload = randomBytes(20 * MB);
    const stream = client.open("example.com:22");
    stream.end(payload);
    expect((await collect(stream)).equals(payload)).toBe(true);
    expect(target).toBe("example.com:22");
  });

  test("a stalled stream holds back its sender, but no other stream", async () => {
    let sent = 0;
    const { client } = await connect((stream, target) => {
      if (target === "echo:1") {
        echo(stream);
        return;
      }
      const chunk = Buffer.alloc(64 * 1024);
      const write = () => {
        let more = !stream.destroyed;
        while (more) {
          sent += chunk.length;
          more = stream.write(chunk);
        }
      };
      stream.on("drain", write);
      write();
    });
    client.open("flood:1");
    await sleep(300);
    expect(sent).toBeGreaterThan(MB);
    expect(sent).toBeLessThan(5 * MB);

    const stream = client.open("echo:1");
    stream.end("still works");
    expect(String(await collect(stream))).toBe("still works");
  });

  test("grows the window of a blocked stream, up to 32 MB, unless the receiver stalls", async () => {
    const [near, far] = createLink();
    let stream: Duplex | undefined;
    track(far, { onStream: (s) => (stream = s) });
    let granted = 0;
    near.on("data", (data: Buffer) => {
      for (let i = 0; i < data.length; i += 9 + data.readUInt32BE(i + 5)) {
        if (data[i] === 4) granted += data.readUInt32BE(i + 9);
      }
    });
    const send = async (data: Buffer) => {
      near.write(data);
      await sleep(50);
    };

    // nobody reads yet, so data piles up
    await send(frame(2, 1, Buffer.from("a:1")));
    await send(frame(3, 1, Buffer.alloc(60000)));
    await send(frame(7, 1));
    expect(granted).toBe(0);

    stream?.resume();
    await sleep(50);
    await send(frame(7, 1));
    expect(granted).toBe(4 * MB);
    for (let i = 0; i < 5; i++) await send(frame(7, 1));
    expect(granted).toBe(28 * MB);
  });

  test("destroying a stream destroys the other end", async () => {
    let far: Duplex | undefined;
    const { client, server } = await connect((stream) => {
      far = stream;
    });
    const stream = client.open("a:1");
    await waitFor(() => !!far, "stream");
    stream.destroy();
    await waitFor(() => !!far?.destroyed, "other end");
    expect(server.size).toBe(0);
  });

  test("losing the link destroys its streams", async () => {
    const { client, near } = await connect(echo);
    const stream = client.open("a:1");
    near.destroy();
    await waitFor(() => stream.destroyed, "stream");
  });

  test("gives up on a link that stays silent", () => {
    jest.useFakeTimers();
    const [near] = createLink();
    track(near, {});
    jest.advanceTimersByTime(20 * 1000);
    expect(near.destroyed).toBe(false);
    jest.advanceTimersByTime(20 * 1000);
    expect(near.destroyed).toBe(true);
  });

  test.each([
    ["an oversized frame", Buffer.from("030000000100ffffff", "hex")],
    [
      "more data than allowed",
      Buffer.concat([
        frame(2, 1, Buffer.from("a:1")),
        ...Array.from({ length: 65 }, () => frame(3, 1, Buffer.alloc(65536))),
      ]),
    ],
    ["a stream opened twice", Buffer.concat([frame(2, 1), frame(2, 1)])],
    ["a malformed window", Buffer.concat([frame(2, 1), frame(4, 1)])],
  ])("closes the link on %s", async (_, data) => {
    const [near, far] = createLink();
    track(far, { onStream: () => undefined });
    near.on("error", () => undefined);
    near.write(data);
    await waitFor(() => far.destroyed, "link to close");
  });

  test("ignores frames of unknown streams", async () => {
    const { client, near } = await connect(echo);
    near.write(frame(3, 999, Buffer.from("late")));
    const stream = client.open("a:1");
    stream.end("ok");
    expect(String(await collect(stream))).toBe("ok");
  });
});

describe("pool of links", () => {
  const pools: MuxPool[] = [];
  afterEach(() => pools.splice(0).forEach((pool) => pool.close()));

  const create = (supported: () => boolean) => {
    const links: Duplex[] = [];
    const pool = new MuxPool((use) => {
      const [near, far] = createLink();
      links.push(near);
      setImmediate(() => {
        use(near);
        if (supported()) new MuxSession(far, { onStream: (s) => s.pipe(s) });
        else far.destroy();
      });
    });
    pools.push(pool);
    const acquire = () =>
      new Promise<MuxSession | null>((resolve) => pool.acquire(resolve));
    return { acquire, links };
  };

  test("spreads the streams over several links", async () => {
    const { acquire, links } = create(() => true);
    await acquire();
    await waitFor(() => links.length === 4, "links");
    await sleep(50);
    const used = new Set<MuxSession | null>();
    for (let i = 0; i < 8; i++) {
      const session = await acquire();
      session?.open("a:1");
      used.add(session);
    }
    expect(used.size).toBe(4);
  });

  test("replaces a lost link", async () => {
    const { acquire, links } = create(() => true);
    await acquire();
    await waitFor(() => links.length === 4, "links");
    await sleep(50);
    links[0].destroy();
    await waitFor(() => links.length === 5, "replacement");
    expect(await acquire()).not.toBeNull();
  });

  test("does without links if the server has no support, and doesn't insist", async () => {
    const { acquire, links } = create(() => false);
    expect(await acquire()).toBeNull();
    expect(await acquire()).toBeNull();
    expect(links).toHaveLength(1);
  });
});
