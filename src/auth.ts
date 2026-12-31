import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { Duplex } from "stream";

// The server opens a tunnel with a random challenge, and the client answers
// with a proof that it knows the secret. So the secret itself never travels,
// and a recorded answer is of no use later. The proof covers what is requested,
// so whoever relays it can't change the target.
const SIZE = 32;
const TIME_LIMIT = 30 * 1000;

const prove = (secret: string, challenge: Buffer, request: string) =>
  createHmac("sha256", secret)
    .update("cactus-tunnel client v1\n")
    .update(challenge)
    .update(request)
    .digest();

/**
 * Take the first bytes from a stream, and leave the rest for what follows. The
 * callback has to be synchronous: the stream can close right after it.
 */
const readStart = (
  stream: Duplex,
  callback: (bytes: Buffer | null, err?: Error) => void
) => {
  let error: Error | undefined;
  const finish = (bytes: Buffer | null) => {
    clearTimeout(timer);
    stream
      .off("readable", onReadable)
      .off("end", onEnd)
      .off("close", onEnd)
      .off("error", onError);
    callback(bytes, error);
  };
  const onReadable = () => {
    const bytes: Buffer | null = stream.read(SIZE);
    // what is left at the end can be shorter
    if (bytes) finish(bytes.length === SIZE ? bytes : null);
  };
  const onEnd = () => finish(null);
  const onError = (err: Error) => (error = err);
  const timer = setTimeout(onEnd, TIME_LIMIT);
  timer.unref();
  stream
    .on("end", onEnd)
    .on("close", onEnd)
    .on("error", onError)
    .on("readable", onReadable);
};

/** Runs on the server. Tells if the client knows the secret. */
export const challengeClient = (
  stream: Duplex,
  secret: string,
  request: string,
  callback: (isTrusted: boolean) => void
) => {
  const challenge = randomBytes(SIZE);
  readStart(stream, (proof) =>
    callback(
      proof !== null &&
        timingSafeEqual(proof, prove(secret, challenge, request))
    )
  );
  stream.write(challenge);
};

/**
 * Runs on the client. Once it called back without an error the tunnel can be
 * used. If the server doesn't accept the answer, it closes the tunnel.
 */
export const answerChallenge = (
  stream: Duplex,
  secret: string,
  request: string,
  callback: (err?: Error) => void
) =>
  readStart(stream, (challenge, err) => {
    if (!challenge) {
      callback(err || new Error("the tunnel server did not ask for the secret"));
      return;
    }
    stream.write(prove(secret, challenge, request));
    callback();
  });

/** An empty secret is a mistake, such as an unset variable: don't run open. */
export const checkSecret = (secret?: string) => {
  if (secret === "") throw new Error("The secret must not be empty.");
};
