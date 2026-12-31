import { PassThrough, Duplex } from "stream";
import WebSocket from "ws";
import { createTunnelStream, keepAlive } from "./core";
import { createFetch } from "./http-fetch";
import { openHttpStream } from "./http-stream";
import { LinkEnd } from "./link-end";
import { MuxSession } from "./mux";
import { MuxPool } from "./mux-pool";
import {
  AllFailed,
  Attempt,
  FinalError,
  limitTime,
  OPEN_LIMIT,
  pickFirst,
  Protocol,
  ProtocolChoice,
  ProtocolOption,
  PROTOCOL_HEAD_START,
} from "./protocol";
import { useProxy } from "./proxy";

/** What another protocol would run into as well */
const isHopeless = ({ code = "" }: NodeJS.ErrnoException) =>
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH)$/.test(code) ||
  /CERT|UNABLE_TO|ERR_TLS/.test(code);

/** The server was reached, but refused. Another one would do the same. */
export class RefusedError extends FinalError {}

/** Neither protocol gets through to a server. */
export class BlockedError extends Error {}

/** A connection of its own, or a link that carries many. */
export type DirectLink = { protocol: Protocol; via: Duplex | MuxSession };

type Options = {
  protocol?: ProtocolOption;
  proxy?: string;
  /** Requests a link that carries many connections */
  sharedConnStr: string;
  /** Prepares such a link, and passes it on */
  unlock: (link: Duplex, use: (link: Duplex) => void) => void;
  onEnd: (end: LinkEnd) => void;
};

/** A tunnel server that the client connects without a bridge. */
export class DirectServer {
  readonly choice: ProtocolChoice;
  private http: ReturnType<typeof createFetch> | null = null;
  /** Keeps the link over plain HTTP, which all connections share */
  private pool: MuxPool | null = null;
  /** Why that link could not be opened. Empty if the server refused it. */
  private httpError = "";

  constructor(private options: Options) {
    this.choice = new ProtocolChoice(options.protocol);
  }

  /** Connect in the way that works. */
  open(connStr: string, isGone: () => boolean): Attempt<DirectLink> {
    const websocket = () => this.openWebSocket(connStr, isGone);
    const http = () => this.openHttp();
    if (this.choice.isHttp()) {
      const attempt = http();
      attempt.opened.then(
        () => this.recheck(),
        // look for the best way again the next time
        () => this.choice.forget()
      );
      return attempt;
    }
    if (this.choice.option === "websocket") return websocket();

    const attempt = pickFirst([websocket, http], PROTOCOL_HEAD_START);
    return {
      opened: attempt.opened.catch((err: Error) => {
        if (!(err instanceof AllFailed)) throw err;
        const [first, second] = err.errors;
        throw new BlockedError(
          `${first.message}. Plain HTTP failed too: ${second.message}`
        );
      }),
      close: attempt.close,
    };
  }

  /** Give up the link that is kept for later connections, if none uses it. */
  release() {
    if (this.pool && !this.pool.isBusy()) this.close();
  }

  close() {
    this.pool?.close();
    this.http?.close();
    this.pool = null;
    this.http = null;
  }

  private openWebSocket(
    connStr: string,
    /** Tells if nobody needs it any more, so its end needs no reason */
    isGone: () => boolean
  ): Attempt<DirectLink> {
    const proxy = this.options.proxy
      ? useProxy(this.options.proxy)
      : undefined;
    const ws = new WebSocket(connStr, {
      perMessageDeflate: false,
      handshakeTimeout: OPEN_LIMIT,
      agent: proxy?.agent,
    });
    keepAlive(ws);
    const end = { opened: false, received: false };
    let error = new Error("closed");
    const opened = new Promise<DirectLink>((resolve, reject) => {
      ws.on("open", () => {
        end.opened = true;
        // at once, as the first message can already be there
        resolve({ protocol: "websocket", via: createTunnelStream(ws) });
      })
        .on("error", (err: NodeJS.ErrnoException) => {
          const message = err.message || err.code || "";
          // a proxy can still take plain requests that it doesn't connect
          const isRefused = proxy?.isRefused(/^(wss|https):/.test(connStr));
          const Type = isHopeless(err) || isRefused ? FinalError : Error;
          error = new Type(proxy ? proxy.explain(message) : message);
        })
        .on("close", (code, reason) => {
          if (!end.opened) reject(error);
          else if (!isGone()) {
            this.options.onEnd({ ...end, code, reason: `${reason}` });
          }
        })
        .once("message", () => (end.received = true));
    });
    // (the limit of the handshake doesn't cover a proxy that doesn't answer)
    return limitTime({ opened, close: () => ws.terminate() });
  }

  private openHttp(): Attempt<DirectLink> {
    const opened = new Promise<DirectLink>((resolve, reject) => {
      this.http = this.http || createFetch(this.options.proxy);
      this.pool = this.pool || new MuxPool(this.openHttpLink, () => 1);
      this.pool.acquire((via) => {
        if (via) resolve({ protocol: "http", via });
        else if (this.httpError) reject(new Error(this.httpError));
        else reject(new RefusedError("refused"));
      }, true);
    });
    // it stays for other connections
    return { opened, close: () => undefined };
  }

  private openHttpLink = (use: (link: Duplex) => void) => {
    const { sharedConnStr, unlock, onEnd } = this.options;
    const link = openHttpStream(sharedConnStr, this.http?.fetch);
    this.httpError = "";
    link.opened.then(
      (streams) => {
        const tunnel = Duplex.fromWeb(
          streams as unknown as Parameters<typeof Duplex.fromWeb>[0]
        );
        tunnel
          .on("error", () => undefined)
          .on("close", () => onEnd(link.end));
        unlock(tunnel, use);
      },
      () => {
        if (link.end.opened) onEnd(link.end);
        else this.httpError = link.end.error || "failed";
        const closed = new PassThrough();
        use(closed);
        closed.destroy();
      }
    );
  };

  /** See if a WebSocket, which is faster, works by now. */
  private recheck() {
    if (!this.choice.isRecheckDue()) return;
    this.choice.delayRecheck();
    this.openWebSocket(this.options.sharedConnStr, () => true).opened.then(
      ({ via }) => {
        (via as Duplex).destroy();
        // the next connection finds out that it works, and tells
        this.choice.forget();
      },
      () => undefined
    );
  }
}
