import {
  HttpEnd,
  HttpMessage,
  HttpOpened,
  LOST,
  MAX_AHEAD,
  MAX_SEND,
  MAX_SENDING,
} from "./http-message";
import { LinkEnd } from "./link-end";
import { FinalError, OPEN_LIMIT } from "./protocol";
import { SocketStream } from "./socket-stream";
import { sleep } from "./utils";

export type HttpInit = {
  method: "POST";
  body: Uint8Array;
  signal: AbortSignal;
  cache: "no-store";
  credentials: "omit";
};
/** Also tells if something on the way holds answers back. */
export type HttpStream = SocketStream & { isHeldBack: () => boolean };

export type HttpFetch = (url: string, init: HttpInit) => Promise<Response>;

/** The server always has something to say at first, so silence means a proxy
 * that holds an answer back until it is complete. */
const HELD_BACK_LIMIT = 3 * 1000;
/** What may wait to be sent */
const MAX_QUEUED = 4 * 1024 * 1024;
/** Tell the server at least that often what was received */
const CONFIRM_SIZE = 2 * 1024 * 1024;
/** Repeat a request for about 6 seconds */
const TRIES = 6;

const encode = (message: HttpMessage, payload: Uint8Array) => {
  const start = new TextEncoder().encode(`${JSON.stringify(message)}\n`);
  const body = new Uint8Array(start.length + payload.length);
  body.set(start);
  body.set(payload, start.length);
  return body;
};

const parse = (text: string): Partial<HttpOpened & HttpEnd> => {
  try {
    return Object(JSON.parse(text));
  } catch {
    return {};
  }
};

/**
 * Open a link of plain HTTP requests as streams. Runs in the browser, and in
 * the client with its own fetch.
 */
export const openHttpStream = (
  connStr: string,
  fetch: HttpFetch = (url, init) => globalThis.fetch(url, init)
): HttpStream => {
  const url = connStr.replace(/^ws/, "http");
  const end: LinkEnd = { opened: false, received: false, code: 0, reason: "" };
  const all = new AbortController();
  let id = "";
  let receiving: AbortController | undefined;

  const post = (
    message: HttpMessage,
    payload = new Uint8Array(0),
    { signal } = all
  ) =>
    fetch(url, {
      method: "POST",
      body: encode(message, payload),
      signal,
      cache: "no-store",
      credentials: "omit",
    });

  const finish = (code: number, reason = "") => {
    if (all.signal.aborted) return;
    end.code = code;
    end.reason = reason;
    all.abort();
    receiving?.abort();
    progress();
    // not needed if this fails, as the server notices the silence
    if (id) {
      const limit = new AbortController();
      const timer = setTimeout(() => limit.abort(), 5000);
      post({ type: "close", id }, undefined, limit)
        .then((response) => response.text())
        .catch(() => undefined)
        .then(() => clearTimeout(timer));
    }
  };

  /** Throws if the answer isn't a good one, and ends the link if it's final. */
  const check = async (response: Response) => {
    if (response.ok) return response;
    const { code, reason } = parse(await response.text());
    if (typeof code === "number") {
      finish(code, `${reason}`);
      throw new FinalError(`${reason}`);
    }
    const error = `it answered ${response.status} ${response.statusText}`;
    throw new Error(error.trim());
  };

  const repeat = async <T>(run: () => Promise<T>): Promise<T> => {
    for (let tries = 1; ; tries++) {
      try {
        return await run();
      } catch (err) {
        if (tries === TRIES) finish(LOST);
        if (all.signal.aborted) throw err;
        await sleep(100 * 2 ** tries);
        if (all.signal.aborted) throw err;
      }
    }
  };

  // receiving

  let received = 0;
  let confirmed = 0;
  let isPolling = false;
  let answer: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let isAnswerEmpty = true;

  const ask = async () => {
    receiving = new AbortController();
    const { signal } = receiving;
    confirmed = received;
    const response = await check(
      await post(
        { type: "receive", id, from: received, poll: isPolling },
        undefined,
        { signal } as AbortController
      )
    );
    isAnswerEmpty = true;
    return response.body?.getReader();
  };

  const receive = () =>
    repeat(async () => {
      const timer =
        received === 0 && !isPolling
          ? setTimeout(() => {
              isPolling = true;
              receiving?.abort();
            }, HELD_BACK_LIMIT)
          : undefined;
      try {
        for (;;) {
          answer = answer || (await ask());
          const chunk = await answer?.read();
          if (chunk?.value?.length) {
            isAnswerEmpty = false;
            received += chunk.value.length;
            end.received = true;
            if (received - confirmed >= CONFIRM_SIZE) send(new Uint8Array(0));
            return chunk.value;
          }
          if (!chunk || chunk.done) {
            answer = undefined;
            // (don't ask again and again without a pause)
            if (isAnswerEmpty) throw new Error("it answered nothing");
          }
        }
      } catch (err) {
        answer = undefined;
        throw err;
      } finally {
        clearTimeout(timer);
      }
    });

  const readable = new ReadableStream<ArrayBuffer>({
    pull: async (controller) => {
      try {
        // streams ask for the first data at once
        await opened;
        controller.enqueue((await receive()) as unknown as ArrayBuffer);
      } catch {
        controller.close();
      }
    },
    cancel: () => finish(0),
  });

  // sending

  const queue: Uint8Array[] = [];
  let queued = 0;
  let sent = 0;
  /** Where the payloads start that are on their way */
  const sending = new Set<number>();
  let waiting: (() => void)[] = [];

  /** Have those check again who wait for something to be sent. */
  const progress = () => {
    const callbacks = waiting;
    waiting = [];
    callbacks.forEach((callback) => callback());
  };
  const waitWhile = async (condition: () => boolean) => {
    while (condition() && !all.signal.aborted) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
  };

  const send = async (payload: Uint8Array) => {
    const at = sent;
    sent += payload.length;
    if (payload.length > 0) sending.add(at);
    try {
      await repeat(async () => {
        confirmed = received;
        const message = { type: "send", id, at, got: received } as const;
        await (await check(await post(message, payload))).text();
      });
    } catch {
      // the link has ended
    }
    if (payload.length > 0) sending.delete(at);
    sendMore();
    progress();
  };

  const take = () => {
    const payload = new Uint8Array(Math.min(queued, MAX_SEND));
    let size = 0;
    while (size < payload.length) {
      const chunk = queue[0];
      const part = chunk.subarray(0, payload.length - size);
      payload.set(part, size);
      size += part.length;
      if (part.length === chunk.length) queue.shift();
      else queue[0] = chunk.subarray(part.length);
    }
    queued -= size;
    return payload;
  };

  const canSend = () => {
    const [oldest = sent] = sending;
    return (
      sending.size < MAX_SENDING &&
      sent - oldest <= MAX_AHEAD - MAX_SEND &&
      queued > 0 &&
      !all.signal.aborted
    );
  };

  const sendMore = () => {
    while (canSend()) {
      send(take());
    }
  };

  const writable = new WritableStream<ArrayBuffer>({
    write: async (data) => {
      const chunk = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      if (chunk.length > 0) queue.push(chunk);
      queued += chunk.length;
      sendMore();
      await waitWhile(() => queued > MAX_QUEUED);
      if (all.signal.aborted) throw new Error("link closed");
    },
    close: async () => {
      await waitWhile(() => queued > 0 || sending.size > 0);
      finish(0);
    },
    abort: () => finish(0),
  });

  const open = async () => {
    const timer = setTimeout(() => {
      end.error = "it did not answer in time";
      all.abort();
    }, OPEN_LIMIT);
    try {
      const response = await check(await post({ type: "open" }));
      const opened = parse(await response.text());
      if (typeof opened.id !== "string") {
        throw new Error("something else than the tunnel server answered");
      }
      // (closed by now, so have the server forget it)
      const isClosed = all.signal.aborted;
      id = opened.id;
      if (isClosed) throw new Error("link closed");
      end.opened = true;
      return { readable, writable };
    } catch (err) {
      // it was reached if it told why it refused
      if (err instanceof FinalError) end.opened = end.code > 0;
      // (browsers don't tell more than "failed to fetch")
      if (!end.opened && !end.error && !(err instanceof TypeError)) {
        end.error = (err as Error).message;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  const opened = open();
  return {
    opened,
    end,
    close: () => finish(0),
    isHeldBack: () => isPolling,
  };
};
