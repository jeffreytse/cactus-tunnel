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

/** Something that no other protocol would do better, such as a bad certificate. */
export class FinalError extends Error {}

/** An attempt to connect, which can be given up. */
export type Attempt<T> = { opened: Promise<T>; close: () => void };

export class BothFailed extends Error {
  constructor(readonly first: Error, readonly second: Error) {
    super(`${first.message}, and ${second.message}`);
  }
}

// A WebSocket normally opens long before that. Some networks don't refuse one,
// but let it wait forever.
const HEAD_START = 3000;

/**
 * Take the preferred connection. If it fails, or takes long, also try the other
 * one, and take what opens first.
 */
export const pickFirst = <T>(
  preferred: Attempt<T>,
  openOther: () => Attempt<T>,
  headStart = HEAD_START
): Promise<T> =>
  new Promise((resolve, reject) => {
    let other: Attempt<T> | undefined;
    const errors: { preferred?: Error; other?: Error } = {};
    let isDone = false;

    const settle = (loser: Attempt<T> | undefined, finish: () => void) => {
      clearTimeout(timer);
      isDone = true;
      loser?.close();
      finish();
    };
    const watch = (attempt: Attempt<T>, name: keyof typeof errors) =>
      attempt.opened.then(
        (value) => {
          if (isDone) attempt.close();
          else {
            settle(name === "other" ? preferred : other, () => resolve(value));
          }
        },
        (err: Error) => {
          if (isDone) return;
          errors[name] = err;
          if (err instanceof FinalError) {
            settle(name === "other" ? preferred : other, () => reject(err));
            return;
          }
          startOther();
          if (errors.preferred && errors.other) {
            const both = new BothFailed(errors.preferred, errors.other);
            settle(undefined, () => reject(both));
          }
        }
      );
    const startOther = () => {
      if (other) return;
      other = openOther();
      watch(other, "other");
    };
    const timer = setTimeout(startOther, headStart);
    watch(preferred, "preferred");
  });
