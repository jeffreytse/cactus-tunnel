import { openHttpStream } from "./http-stream";
import { LinkEnd } from "./link-end";
import {
  AllFailed,
  Attempt,
  FinalError,
  limitTime,
  pickFirst,
  Protocol,
  ProtocolOption,
  PROTOCOL_HEAD_START,
  SERVER_HEAD_START,
} from "./protocol";
import { openSocketStream, SocketStream } from "./socket-stream";

/** A tunnel server, and what to connect it with */
export type LinkTarget = { url: string; protocol: ProtocolOption };

/** Which of the targets a link was made to, and what with */
export type LinkUsed = { index: number; protocol: Protocol };

export type ServerLink = SocketStream & { getUsed: () => LinkUsed | undefined };

type Streams = SocketStream["opened"] extends Promise<infer T> ? T : never;
type Opened = { protocol: Protocol; stream: SocketStream; streams: Streams };

/** The server was reached, but refused. */
class Refused extends FinalError {
  constructor(readonly end: LinkEnd) {
    super(end.reason);
  }
}

const connect = (stream: SocketStream, protocol: Protocol): Attempt<Opened> =>
  limitTime({
    opened: stream.opened.then(
      (streams) => ({ protocol, stream, streams }),
      () => {
        if (stream.end.opened) throw new Refused(stream.end);
        throw new Error(stream.end.error || "");
      }
    ),
    close: stream.close,
  });

const connectServer = ({ url, protocol }: LinkTarget): Attempt<Opened> => {
  const websocket = () => connect(openSocketStream(url), "websocket");
  const http = () => connect(openHttpStream(url), "http");
  if (protocol === "websocket") return websocket();
  if (protocol === "http") return http();
  return pickFirst([websocket, http], PROTOCOL_HEAD_START);
};

/** Browsers don't tell why a WebSocket failed, but may do for plain HTTP. */
const getReason = (err: Error): string | undefined =>
  (err instanceof AllFailed ? err.errors : [err])
    .map(({ message }) => message)
    .filter(Boolean)
    .pop();

/** Connect a tunnel server from the browser, in the way that works. */
export const openServerLink = (targets: LinkTarget[]): ServerLink => {
  const attempt = pickFirst(
    targets.map((target, index) => () => {
      const { opened, close } = connectServer(target);
      return { opened: opened.then((link) => ({ index, link })), close };
    }),
    SERVER_HEAD_START
  );
  let used: { index: number; link: Opened } | undefined;
  let end: LinkEnd = { opened: false, received: false, code: 0, reason: "" };

  return {
    opened: attempt.opened.then(
      (opened) => {
        used = opened;
        return opened.link.streams;
      },
      (err: Error) => {
        if (err instanceof Refused) end = err.end;
        else if (err instanceof AllFailed) {
          end.failures = err.errors.map((error, index) => ({
            index,
            error: getReason(error),
          }));
        }
        throw err;
      }
    ),
    getUsed: () => used && { index: used.index, protocol: used.link.protocol },
    get end() {
      return used ? used.link.stream.end : end;
    },
    close: () => (used ? used.link.stream.close() : attempt.close()),
  };
};
