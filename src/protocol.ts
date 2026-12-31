/** How a link to the tunnel server is made. Encrypted if its URL is `wss://`. */
export type Protocol = "websocket" | "http";

export const PROTOCOLS = ["auto", "websocket", "http"] as const;
export type ProtocolOption = typeof PROTOCOLS[number];

export const checkProtocol = (value?: string) => {
  if (value === undefined || PROTOCOLS.some((name) => name === value)) return;
  throw new Error(
    `The protocol has to be one of ${PROTOCOLS.join(", ")}, not "${value}".`
  );
};

/** Go straight to plain HTTP for that long after WebSockets didn't work */
const RECHECK_DELAY = 5 * 60 * 1000;

/** What to connect a server with, and what worked the last time. */
export class ProtocolChoice {
  known: Protocol | null = null;
  recheckAt = 0;

  constructor(readonly option: ProtocolOption = "auto") {}

  /** Tells if there is no need to try a WebSocket first. */
  isHttp() {
    if (this.option !== "auto") return this.option === "http";
    return this.known === "http";
  }

  /** Tells, from time to time, to see if WebSockets work by now. */
  isRecheckDue() {
    return (
      this.option === "auto" &&
      this.known === "http" &&
      Date.now() >= this.recheckAt
    );
  }

  delayRecheck() {
    this.recheckAt = Date.now() + RECHECK_DELAY;
  }

  /** Returns true if that is new. */
  set(protocol: Protocol) {
    if (this.known === protocol) return false;
    this.known = protocol;
    this.delayRecheck();
    return true;
  }

  forget() {
    this.known = null;
  }
}

/** How long opening a connection may take */
export const OPEN_LIMIT = 10 * 1000;
/** A WebSocket normally opens long before that. Some networks don't refuse one,
 * but let it wait forever. */
export const PROTOCOL_HEAD_START = 3 * 1000;
/** Longer, so that a server has the time to try both */
export const SERVER_HEAD_START = 5 * 1000;

/** Something that no other way would do better, such as a wrong secret. */
export class FinalError extends Error {}

/** Every way failed. Has the errors in the order of the ways. */
export class AllFailed extends Error {
  constructor(readonly errors: Error[]) {
    super(errors.map(({ message }) => message).join(", "));
  }
}

/** An attempt to connect, which can be given up. */
export type Attempt<T> = { opened: Promise<T>; close: () => void };

/**
 * Take the first way that works. The next one is tried once the one before it
 * failed, or takes long. What opens first is used, and the rest is closed.
 */
export const pickFirst = <T>(
  ways: (() => Attempt<T>)[],
  headStart: number
): Attempt<T> => {
  const attempts: Attempt<T>[] = [];
  const errors: Error[] = [];
  let failed = 0;
  let isDone = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: () => void;
  let fail: (err: Error) => void;

  const settle = (winner?: Attempt<T>) => {
    clearTimeout(timer);
    isDone = true;
    attempts.forEach((attempt) => attempt === winner || attempt.close());
  };

  const opened = new Promise<T>((resolve, reject) => {
    fail = (err) => {
      settle();
      reject(err);
    };
    const start = () => {
      clearTimeout(timer);
      const index = attempts.length;
      if (isDone || index === ways.length) return;

      let attempt: Attempt<T>;
      try {
        attempt = ways[index]();
      } catch (err) {
        attempt = {
          opened: Promise.reject(err),
          close: () => undefined,
        };
      }
      attempts.push(attempt);
      timer = setTimeout(start, headStart);
      attempt.opened.then(
        (value) => {
          if (isDone) {
            attempt.close();
            return;
          }
          settle(attempt);
          finish = attempt.close;
          resolve(value);
        },
        (err: Error) => {
          if (isDone) return;
          errors[index] = err;
          failed++;
          if (err instanceof FinalError) fail(err);
          else if (failed === ways.length) fail(new AllFailed(errors));
          // the ones after it are on their way otherwise
          else if (index === attempts.length - 1) start();
        }
      );
    };
    finish = () => fail(new Error("closed"));
    start();
    if (ways.length === 0) fail(new AllFailed([]));
  });
  return { opened, close: () => finish() };
};

/** Give up an attempt that takes too long. */
export const limitTime = <T>(
  attempt: Attempt<T>,
  limit = OPEN_LIMIT
): Attempt<T> => ({
  opened: new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("it did not answer in time"));
      attempt.close();
    }, limit);
    attempt.opened.then(resolve, reject).then(() => clearTimeout(timer));
  }),
  close: attempt.close,
});
