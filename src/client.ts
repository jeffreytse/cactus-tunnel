import { RequestHandler } from "express";
import { randomUUID } from "crypto";
import { Server, Socket } from "net";
import { Duplex, PassThrough } from "stream";
import WebSocket from "ws";
import {
  createTcpServer,
  createTunnelStream,
  createWebServer,
  HostAddressInfo,
  joinTunnel,
  keepAlive,
  TcpServerOptions,
  WebServer,
  WebServerOptions,
  WebSocketHandler,
  logger as coreLogger,
} from "./core";
import { answerChallenge, checkSecret } from "./auth";
import { BridgeCtrlData, BridgeReport, ServerInfo } from "./bridge";
import { createFetch } from "./http-fetch";
import { openHttpStream } from "./http-stream";
import { explainEnd, explainTarget, LinkEnd, toPrintable } from "./link-end";
import { MuxSession } from "./mux";
import { LINKS, MuxPool } from "./mux-pool";
import { isOwnAddress, isOwnPage } from "./origin";
import {
  Attempt,
  BothFailed,
  checkProtocol,
  FinalError,
  pickFirst,
  Protocol,
  ProtocolOption,
} from "./protocol";
import { parseProxy, useProxy } from "./proxy";
import {
  sleep,
  assignDeep,
  formAuthConnStr,
  formConnStr,
  formMuxConnStr,
  formTunnelUrl,
  fixAddress,
  MUX_REQUEST,
} from "./utils";
import { createLogger, LoggerOptions } from "./logger";
import net from "net";
import open from "open";
import winston from "winston";

type ClientOptions = {
  listen: HostAddressInfo;
  server: string;
  target: string;
  /** Has to be the one of the server, if that has one */
  secret?: string;
  bridge?: HostAddressInfo;
  /** HTTP proxy to the server in direct mode. The browser has its own. */
  proxy?: string;
  /** How to connect the server. By default, it takes what works. */
  protocol?: ProtocolOption;
  logger?: LoggerOptions;
  /** Gets told what connections are made with, and when that changes */
  onProtocol?: (protocol: Protocol) => void;
  /** Gets the reason when connections fail, in words for the user */
  onProblem?: (message: string) => void;
  callback?: (server?: net.Server) => void;
};

// Connections often fail in quick succession, so don't repeat the reason
const REPEAT_DELAY = 5 * 1000;

// For how long to go straight to plain HTTP after WebSockets didn't work
const RECHECK_DELAY = 5 * 60 * 1000;

const OPEN_LIMIT = 30 * 1000;

/** What another protocol would run into as well */
const isFinal = ({ code = "" }: NodeJS.ErrnoException) =>
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH)$/.test(code) ||
  /CERT|UNABLE_TO|ERR_TLS/.test(code);

type PendingTunnel = {
  connStr: string;
  /** Carries many connections. Only that can do without a WebSocket. */
  isShared: boolean;
  attach: (tunnel: Duplex) => void;
};

type ClientMeta = {
  tcpServer: Server | null;
  clients: Socket[];
  bridge: {
    ctrl: WebSocket | null;
    origin: string;
    /** Data tunnels that the bridge still has to open */
    pending: Map<string, PendingTunnel>;
  };
  /** Links that carry many connections, if the server supports it */
  pool: MuxPool | null;
  /** Makes the requests of direct mode over plain HTTP */
  http: ReturnType<typeof createFetch> | null;
  /** Why the last link over plain HTTP could not be opened */
  httpError: string;
  /** What worked the last time */
  protocol: Protocol | null;
  /** When to try a WebSocket again */
  recheckAt: number;
  mode: "direct" | "bridge";
  /** Why connections fail, until one works again */
  problem: { message: string; toldAt: number };
};

export interface IClient {
  options: ClientOptions;
  logger: winston.Logger;
  app: WebServer | null;
  meta: ClientMeta;
  tcpConnectionHandler(local: Socket): void;
  closeProxyServer(callback?: (err?: Error) => void): void;
  createProxyServer(opt: TcpServerOptions): net.Server;
  ctrlHandler: WebSocketHandler;
  dataHandler: WebSocketHandler;
  serverHandler: RequestHandler;
  pageHandler: RequestHandler;
  isBridgeOpened(): boolean;
  getBridgeUrl(): string;
  autoOpenBridge(url: string, retries: number): void;
  createBridge(opt: WebServerOptions): WebServer;
  close(callback?: (err?: Error) => void): void;
  create(opt: ClientOptions): void;
}

class Client implements IClient {
  options: ClientOptions = {
    listen: {
      port: -1,
    },
    bridge: {
      port: -1,
    },
    logger: {
      level: "info",
      silent: true,
    },
    server: "",
    target: "",
  };

  logger = createLogger({ label: "cactus-tunnel:client" });

  app: WebServer | null = null;

  meta: ClientMeta = {
    tcpServer: null,
    clients: [],
    bridge: {
      ctrl: null,
      origin: "",
      pending: new Map(),
    },
    pool: null,
    http: null,
    httpError: "",
    protocol: null,
    recheckAt: 0,
    mode: "direct",
    problem: { message: "", toldAt: 0 },
  };

  constructor(options: ClientOptions) {
    this.create(options);
  }

  tcpConnectionHandler = (local: Socket) => {
    this.logger.info("new client connection...");
    this.meta.clients.push(local);
    local.setNoDelay(true);
    local.setKeepAlive(true, 30000);

    const { server, secret } = this.options;
    const target = fixAddress(this.options.target);
    const connStr =
      secret === undefined
        ? formConnStr(server, target)
        : formAuthConnStr(server, target);
    this.logger.info(`connecting to remote target: ${connStr}`);

    // handle events from the start, as waiting for the bridge can take long
    local
      .on("error", (err: Error) => this.logger.error(err.message))
      .on("close", () => {
        const index = this.meta.clients.indexOf(local);
        if (index !== -1) this.meta.clients.splice(index, 1);
        this.logger.info("local connection closed!");
      });

    const attach = (remote: Duplex) => {
      remote
        .on("error", (err: Error) => this.logger.error(err.message))
        .on("close", () => this.logger.info("remote connection closed!"));
      // it can be gone by the time that the server knows the secret
      if (local.destroyed) remote.destroy();
      else {
        joinTunnel(remote, local);
        remote.once("data", () => this.setProblem(""));
      }
    };
    const attachTunnel = (tunnel: Duplex) =>
      this.unlock(tunnel, target, attach);

    const attachSession = (session: MuxSession) => {
      if (local.destroyed) return;
      const stream = session.open(target);
      stream.on("refused", (reason: string) =>
        this.setProblem(explainTarget(target, reason))
      );
      attach(stream);
    };

    if (this.meta.mode === "direct") {
      this.connectDirectly(local, connStr, attachTunnel, attachSession);
      return;
    }

    const isHttp = this.usesHttp();
    this.meta.pool?.acquire((session) => {
      if (local.destroyed) return;
      if (session) {
        attachSession(session);
        return;
      }
      if (isHttp) {
        // the page told why
        this.forgetHttp();
        local.destroy();
        return;
      }
      this.logger.info(
        "no shared link: the tunnel server is older, unreachable or refused it"
      );
      const id = this.requestTunnel(connStr, false, attachTunnel);
      local.on("close", () => this.meta.bridge.pending.delete(id));
    }, isHttp);
  };

  /** Connect the server without a bridge, in the way that works. */
  connectDirectly = async (
    local: Socket,
    connStr: string,
    attachTunnel: (tunnel: Duplex) => void,
    attachSession: (session: MuxSession) => void
  ) => {
    type Opened = Duplex | MuxSession;
    let socket: Attempt<Opened> | undefined;
    let isOpen = false;
    const openHttp = (): Attempt<Opened> => ({
      opened: this.acquireHttp(),
      // it stays for other connections
      close: () => undefined,
    });
    const isHttp = this.usesHttp();
    const open = (): Promise<Opened> => {
      if (isHttp) return openHttp().opened;
      socket = this.openWebSocket(connStr, () => local.destroyed);
      return this.options.protocol === "websocket"
        ? socket.opened
        : pickFirst(socket, openHttp);
    };
    // (once it is open, it closes after what is left was sent)
    local.on("close", () => isOpen || socket?.close());

    try {
      const opened = await open();
      isOpen = true;
      if (opened instanceof MuxSession) {
        this.setProtocol("http");
        attachSession(opened);
      } else {
        this.setProtocol("websocket");
        attachTunnel(opened);
      }
    } catch (err) {
      if (local.destroyed) return;
      this.forgetHttp();
      this.reportFailure(err as Error);
      local.destroy();
      return;
    }
    if (isHttp) this.recheckWebSocket();
  };

  reportFailure = (err: Error) => {
    // (it is empty if the server told why it refused)
    if (!err.message) return;
    const error =
      err instanceof BothFailed
        ? `${err.first.message}. Plain HTTP failed too: ${err.second.message}. ` +
          "Bridge mode may still work."
        : err.message;
    this.handleEnd({
      opened: false,
      received: false,
      code: 0,
      reason: "",
      error,
    });
  };

  openWebSocket = (
    connStr: string,
    /** Tells if nobody needs it any more, so its end needs no reason */
    isGone: () => boolean
  ): Attempt<Duplex> => {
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
    const opened = new Promise<Duplex>((resolve, reject) => {
      ws.on("open", () => {
        end.opened = true;
        // at once, as the first message can already be there
        resolve(createTunnelStream(ws));
      })
        .on("error", (err: NodeJS.ErrnoException) => {
          const message = err.message || err.code || "";
          // a proxy can still take plain requests that it doesn't connect
          const isRefused = proxy?.isRefused(/^(wss|https):/.test(connStr));
          const Type = isFinal(err) || isRefused ? FinalError : Error;
          error = new Type(proxy ? proxy.explain(message) : message);
        })
        .on("close", (code, reason) => {
          if (!end.opened) reject(error);
          else if (!isGone()) {
            this.handleEnd({ ...end, code, reason: `${reason}` });
          }
        })
        .once("message", () => (end.received = true));
    });
    return { opened, close: () => ws.terminate() };
  };

  /** Get the link over plain HTTP that all connections share. */
  acquireHttp = () =>
    new Promise<MuxSession>((resolve, reject) => {
      this.meta.http = this.meta.http || createFetch(this.options.proxy);
      this.meta.pool =
        this.meta.pool || new MuxPool(this.openHttpLink, this.countLinks);
      this.meta.pool.acquire((session) => {
        if (session) resolve(session);
        else reject(new Error(this.meta.httpError));
      }, true);
    });

  openHttpLink = (use: (link: Duplex) => void) => {
    const link = openHttpStream(this.getSharedConnStr(), this.meta.http?.fetch);
    this.meta.httpError = "";
    link.opened.then(
      (streams) => {
        const tunnel = Duplex.fromWeb(
          streams as unknown as Parameters<typeof Duplex.fromWeb>[0]
        );
        tunnel
          .on("error", (err: Error) => this.logger.error(err.message))
          .on("close", () => this.handleEnd(link.end));
        this.unlock(tunnel, MUX_REQUEST, use);
      },
      () => {
        if (link.end.opened) this.handleEnd(link.end);
        else this.meta.httpError = link.end.error || "failed";
        const closed = new PassThrough();
        use(closed);
        closed.destroy();
      }
    );
  };

  getSharedConnStr = () =>
    this.options.secret === undefined
      ? formMuxConnStr(this.options.server)
      : formAuthConnStr(this.options.server, MUX_REQUEST);

  /** Browsers allow 6 requests at the same time to a server, and a link needs 5. */
  countLinks = () => (this.usesHttp() ? 1 : LINKS);

  /** Tells if there is no need to try a WebSocket first. */
  usesHttp = () => {
    const { protocol = "auto" } = this.options;
    if (protocol !== "auto") return protocol === "http";
    return this.meta.protocol === "http";
  };

  /** Look for the best way again with the next connection. */
  forgetHttp = () => {
    if (this.meta.protocol === "http") this.meta.protocol = null;
  };

  setProtocol = (protocol: Protocol) => {
    if (this.meta.protocol === protocol) return;
    this.meta.protocol = protocol;
    this.meta.recheckAt = Date.now() + RECHECK_DELAY;
    this.logger.info(`connected with: ${protocol}`);
    this.options.onProtocol?.(protocol);
  };

  /** See from time to time if a WebSocket, which is faster, works by now. */
  recheckWebSocket = () => {
    if (this.options.protocol === "http") return;
    if (Date.now() < this.meta.recheckAt) return;
    this.meta.recheckAt = Date.now() + RECHECK_DELAY;
    this.openWebSocket(this.getSharedConnStr(), () => true).opened.then(
      (tunnel) => {
        tunnel.destroy();
        this.setProtocol("websocket");
      },
      () => undefined
    );
  };

  handleEnd = (end: LinkEnd) => {
    const problem = explainEnd(end, this.options);
    if (problem) this.setProblem(problem);
  };

  /** Tell the user why connections fail, or that they work again. */
  setProblem = (text: string) => {
    const { problem } = this.meta;
    const message = toPrintable(text);
    if (!message && !problem.message) return;

    const isRepeated =
      message === problem.message &&
      Date.now() - problem.toldAt < REPEAT_DELAY;
    if (message && !isRepeated) {
      problem.toldAt = Date.now();
      this.logger.error(message);
      this.options.onProblem?.(message);
    }
    if (message === problem.message) return;
    problem.message = message;
    if (this.meta.bridge.ctrl) this.sendProblem(this.meta.bridge.ctrl);
  };

  sendProblem = (ctrl: WebSocket) => {
    const ctrlData: BridgeCtrlData = {
      type: "problem",
      data: this.meta.problem.message,
    };
    ctrl.send(JSON.stringify(ctrlData));
  };

  /**
   * Prove to the server that this client knows the secret, if there is one. If
   * that fails, what is passed on is a tunnel that closes.
   */
  unlock = (
    tunnel: Duplex,
    request: string,
    attach: PendingTunnel["attach"]
  ) => {
    const { secret } = this.options;
    if (secret === undefined) {
      attach(tunnel);
      return;
    }
    answerChallenge(tunnel, secret, request, (err) => {
      if (!err) {
        attach(tunnel);
        return;
      }
      this.logger.error(err.message);
      tunnel.destroy();
      const closed = new PassThrough();
      attach(closed);
      closed.destroy();
    });
  };

  /** Have the bridge open a data tunnel, now or once it is connected. */
  requestTunnel = (
    connStr: string,
    isShared: boolean,
    attach: PendingTunnel["attach"]
  ) => {
    const id = randomUUID();
    const tunnel = { connStr, isShared, attach };
    this.meta.bridge.pending.set(id, tunnel);
    this.sendRequest(id, tunnel);
    return id;
  };

  getBridgeProtocol = (): ProtocolOption => {
    if (this.options.protocol !== "auto" && this.options.protocol) {
      return this.options.protocol;
    }
    return this.usesHttp() && Date.now() < this.meta.recheckAt
      ? "http"
      : "auto";
  };

  sendRequest = (id: string, { connStr, isShared }: PendingTunnel) => {
    const { ctrl } = this.meta.bridge;
    if (!ctrl) {
      this.logger.info("waiting for the bridge...");
      return;
    }
    const ctrlData: BridgeCtrlData = {
      type: "connect",
      data: {
        id,
        query: connStr.slice(connStr.indexOf("?") + 1),
        protocol: isShared ? this.getBridgeProtocol() : "websocket",
      },
    };
    ctrl.send(JSON.stringify(ctrlData));
  };

  closeProxyServer = (callback?: (err?: Error) => void) => {
    this.meta.clients.forEach((client) => client.end(() => client.destroy()));
    this.meta.clients = [];
    const server = this.meta.tcpServer;
    this.meta.tcpServer = null;
    if (server) {
      server.close((err?: Error) => {
        server.unref();
        callback?.(err);
      });
    } else {
      callback?.();
    }
  };

  createProxyServer = (opt: TcpServerOptions) => {
    // destroy old proxy server
    if (this.meta.tcpServer) {
      this.closeProxyServer(() => {
        this.logger.info("closed old proxy server");
      });
    }

    // create TCP proxy server
    const server = createTcpServer({
      port: opt.port,
      hostname: opt.hostname,
      callback: (server: Server) => {
        const addressInfo = server?.address();
        if (typeof addressInfo !== "string") {
          this.logger.info(
            `TCP Server listen at tcp://${addressInfo?.address}:${addressInfo?.port}`
          );
        }
        opt.callback && opt.callback(server);
      },
    });
    server.on("connection", (local) => {
      this.tcpConnectionHandler(local);
    });

    this.meta.tcpServer = server;

    return server;
  };

  /** Keep other websites from acting as the bridge. */
  fromOwnPage =
    (handler: WebSocketHandler): WebSocketHandler =>
    (ws, req) => {
      if (isOwnPage(req, this.options.bridge?.hostname)) {
        handler(ws, req);
        return;
      }
      this.logger.error(`refused a bridge from ${req.headers.origin}`);
      ws.on("error", (err: Error) => this.logger.error(err.message));
      ws.close(1008);
    };

  ctrlHandler: WebSocketHandler = (ws, req) => {
    const { bridge } = this.meta;
    bridge.ctrl?.close();
    bridge.ctrl = ws;
    bridge.origin = req.headers.origin || "";

    ws.on("error", (err: Error) => this.logger.error(err.message));

    ws.on("close", () => {
      // it may have been replaced already
      if (bridge.ctrl === ws) bridge.ctrl = null;
      this.logger.info("bridge ctrl tunnel disconnected!");
    });

    ws.on("message", (message) => {
      try {
        const report: BridgeReport = JSON.parse(message.toString());
        if (report.type === "end") this.handleEnd(report.data);
        if (report.type === "open") this.setProtocol(report.data);
      } catch {
        this.logger.error("unknown bridge message!");
      }
    });

    this.logger.info("bridge ctrl tunnel connected!");
    if (this.meta.problem.message) this.sendProblem(ws);
    bridge.pending.forEach((tunnel, id) => this.sendRequest(id, tunnel));
  };

  dataHandler: WebSocketHandler = (ws, req) => {
    ws.on("error", (err: Error) => this.logger.error(err.message));

    const { pending } = this.meta.bridge;
    const id = new URL(req.url || "", "http://localhost").searchParams.get("id");
    const tunnel = pending.get(id || "");
    if (!id || !tunnel) {
      this.logger.error("unknown bridge data tunnel!");
      ws.close();
      return;
    }

    pending.delete(id);
    tunnel.attach(createTunnelStream(ws));
    this.logger.info("bridge data tunnel connected!");
  };

  /** Tells the page which tunnel server to connect. */
  serverHandler: RequestHandler = (req, res) => {
    if (!isOwnAddress(req, this.options.bridge?.hostname)) {
      this.logger.error(`refused to answer ${req.headers.host}`);
      res.sendStatus(403);
      return;
    }
    const info: ServerInfo = { tunnelUrl: formTunnelUrl(this.options.server) };
    res.set("Cache-Control", "no-store").json(info);
  };

  pageHandler: RequestHandler = (_, res) => {
    res.render("index");
  };

  isBridgeOpened = () => {
    return this.meta.bridge.ctrl !== null;
  };

  getBridgeUrl = () => {
    const hostname = fixAddress(this.options.bridge?.hostname || "localhost");
    return `http://${hostname}:${this.options.bridge?.port}`;
  };

  autoOpenBridge = async (url = this.getBridgeUrl(), retries = 6) => {
    let time = 0;
    while (!this.isBridgeOpened() && ++time < retries) {
      await sleep(500);
    }
    if (!this.isBridgeOpened()) {
      this.logger.info(`auto opening bridge ${url}`);
      open(url);
      return true;
    }
    return false;
  };

  createBridge = (opt: WebServerOptions) => {
    const app = createWebServer({
      port: opt.port,
      hostname: opt.hostname,
      callback: (server) => {
        const addressInfo = server?.address();
        if (typeof addressInfo !== "string") {
          this.logger.info(
            `Tunnel Bridge listening at http://${addressInfo?.address}:${addressInfo?.port}`
          );
        }
        opt.callback && opt.callback(server);
      },
    });
    app.ws("/ctrl", this.fromOwnPage(this.ctrlHandler));
    app.ws("/data", this.fromOwnPage(this.dataHandler));
    app.get("/server", this.serverHandler);
    app.get("/", this.pageHandler);
    return app;
  };

  close = (callback?: (err?: Error) => void) => {
    this.logger.info("tunnel client is closing...");
    // the web server waits for its open connections
    this.meta.pool?.close();
    this.meta.http?.close();
    this.meta.bridge.ctrl?.terminate();
    const cb = (err?: Error) => {
      this.logger.info("tunnel client closed!");
      callback && callback(err);
    };
    this.closeProxyServer(() => {
      if (!this.app) {
        cb();
        return;
      }
      this.app.server.close(cb);
      this.app.server.unref();
    });
  };

  create = (opt: ClientOptions) => {
    checkSecret(opt.secret);
    if (opt.proxy) parseProxy(opt.proxy);
    checkProtocol(opt.protocol);
    this.options = assignDeep(this.options, opt) as ClientOptions;

    if (this.options.logger?.level !== undefined) {
      this.logger.level = this.options.logger.level;
      coreLogger.level = this.options.logger.level;
    }
    if (this.options.logger?.silent !== undefined) {
      this.logger.silent = this.options.logger.silent;
      coreLogger.silent = this.options.logger.silent;
    }

    if (opt.bridge) {
      this.meta.mode = "bridge";
      this.meta.pool = new MuxPool(
        (use) =>
          this.requestTunnel(this.getSharedConnStr(), true, (tunnel) =>
            this.unlock(tunnel, MUX_REQUEST, use)
          ),
        this.countLinks
      );
    }

    this.createProxyServer({
      ...opt.listen,
      callback: (server) => {
        // check if enable the bridge
        if (!opt.bridge) {
          opt.callback && opt.callback(server);
          return;
        }
        this.app = this.createBridge({
          ...opt.bridge,
          callback: () => {
            opt.callback && opt.callback(server);
          },
        });
      },
    });

    this.logger.info(`tunnel mode: ${this.meta.mode}`);
  };
}

export default Client;
