import { openHttpStream } from "./http-stream";
import { limitTime, OPEN_LIMIT } from "./protocol";
import { openSocketStream, SocketStream } from "./socket-stream";

/** What a browser finds out about the way to a tunnel server. */
export type Check = {
  /** Address of the tunnel server to open in a tab */
  url: string;
  websocket: boolean;
  http: boolean;
  /** Something on the way waits for the end of an answer to pass it on */
  isHeldBack: boolean;
  /** Something answers, even if it isn't the tunnel server */
  isAnswered: boolean;
};

/** Tells if the server's first bytes arrive, or its reason to refuse. */
const isWorking = async (stream: SocketStream) => {
  const first = stream.opened.then(({ readable }) =>
    readable.getReader().read()
  );
  try {
    await limitTime({ opened: first, close: stream.close }).opened;
    return stream.end.received || stream.end.code > 0;
  } catch {
    return stream.end.opened && stream.end.code > 0;
  } finally {
    stream.close();
  }
};

const isAnswering = async (url: string) => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), OPEN_LIMIT);
  try {
    // the answer itself stays hidden from the page
    await fetch(url, {
      mode: "no-cors",
      cache: "no-store",
      signal: limit.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

/** @param query has the server say something at once, on either protocol */
export const checkServer = async (
  tunnelUrl: string,
  query: string
): Promise<Check> => {
  const connStr = `${tunnelUrl}?${query}`;
  const url = tunnelUrl.replace(/^ws/, "http").replace(/tunnel$/, "version");
  const plain = openHttpStream(connStr);
  const [websocket, http, isAnswered] = await Promise.all([
    isWorking(openSocketStream(connStr)),
    isWorking(plain),
    isAnswering(url),
  ]);
  return {
    url,
    websocket,
    http,
    isHeldBack: http && plain.isHeldBack(),
    isAnswered: isAnswered || websocket || http,
  };
};

/** Tell the result to the user. */
export const explainCheck = (check: Check): string => {
  const { websocket, http, isHeldBack, isAnswered } = check;
  if (websocket && http) return "works, with WebSockets and plain HTTP.";
  if (websocket) return "works, but only with WebSockets.";
  if (http) {
    return isHeldBack
      ? "works with plain HTTP. WebSockets are blocked, and something holds answers back, which makes it slower."
      : "works with plain HTTP. WebSockets are blocked.";
  }
  if (isAnswered) {
    return "something else answers in its place, such as a login page, or a page that tells it is blocked. Open it in a tab, log in if it asks you to, and check again.";
  }
  return "nothing answers. The server may be down, the network may block it, or its certificate may not be trusted. Open it in a tab to see more.";
};
