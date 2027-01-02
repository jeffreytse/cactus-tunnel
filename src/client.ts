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
  TcpServerOptions,
  WebServer,
  WebServerOptions,
  WebSocketHandler,
  logger as coreLogger,
} from "./core";
import { answerChallenge, checkSecret } from "./auth";
import { BridgeCtrlData, BridgeReport, ServerInfo } from "./bridge";
import {
  BlockedError,
  DirectLink,
  DirectServer,
  RefusedError,
} from "./direct-server";
import { explainEnd, explainTarget, LinkEnd, toPrintable } from "./link-end";
import { MuxSession } from "./mux";
import { LINKS, MuxPool } from "./mux-pool";
import { isOwnAddress, isOwnPage } from "./origin";
import {
  AllFailed,
  Attempt,
  checkProtocol,
  FinalError,
  pickFirst,
  Protocol,
  ProtocolChoice,
  ProtocolOption,
  SERVER_HEAD_START,
} from "./protocol";
import { parseProxy } from "./proxy";
import {
  sleep,
  assignDeep,
  formAuthConnStr,
  formConnStr,
  formMuxConnStr,
  formTunnelUrl,
  fixAddress,
  MUX_REQUEST,
  parseServers,
} from "./utils";
import { createLogger, LoggerOptions } from "./logger";
import net from "net";
import open from "open";
import winston from "winston";

type BridgeOptions = HostAddressInfo & {
  /** Where a proxy serves the page, e.g. https://tunnel.example.com */
  origin?: string;
};

type ClientOptions = {
  listen: HostAddressInfo;
  /** URL of the tunnel server, or several to try, separated by commas */
  server: string;
  target: string;
  /** Has to be the one of the server, if that has one */
  secret?: string;
  bridge?: BridgeOptions;
  /** HTTP proxy to a server in direct mode. The browser has its own. */
  proxy?: string | ((server: string) => string | undefined);
  /** How to connect the server. By default, it takes what works. */
  protocol?: ProtocolOption;
  logger?: LoggerOptions;
  /** Gets told what connections are made with, and when that changes */
  onProtocol?: (protocol: Protocol, server: string) => void;
  /** Gets the reason when connections fail, in words for the user */
  onProblem?: (message: string) => void;
  callback?: (server?: net.Server) => void;
};

// Connections often fail in quick succession, so don't repeat the reason
const REPEAT_DELAY = 5 * 1000;

type PendingTunnel = {
  query: string;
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
  /** Links of the bridge that carry many connections, if the server can */
  pool: MuxPool | null;
  /** The server that worked the last time */
  server: string;
  /** What worked with each server through the bridge */
  choices: Map<string, ProtocolChoice>;
  /** The servers without a bridge */
  direct: Map<string, DirectServer>;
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
    server: "",
    choices: new Map(),
    direct: new Map(),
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

    const target = fixAddress(this.options.target);
    this.logger.info(`connecting to remote target: ${target}`);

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
      this.connectDirectly(local, target, attachTunnel, attachSession);
      return;
    }

    // without a WebSocket, there is no other way than a shared link
    const choice = this.getChoice(this.getServers()[0]);
    const isHttp = choice.isHttp();
    this.meta.pool?.acquire((session) => {
      if (local.destroyed) return;
      if (session) {
        attachSession(session);
        return;
      }
      if (isHttp) {
        // the page told why
        choice.forget();
        local.destroy();
        return;
      }
      this.logger.info(
        "no shared link: the tunnel server is older, unreachable or refused it"
      );
      const id = this.requestTunnel(this.formQuery(target), false, attachTunnel);
      local.on("close", () => this.meta.bridge.pending.delete(id));
    }, isHttp);
  };

  /** Connect a server without a bridge, in the way that works. */
  connectDirectly = async (
    local: Socket,
    target: string,
    attachTunnel: (tunnel: Duplex) => void,
    attachSession: (session: MuxSession) => void
  ) => {
    type Opened = { server: string; link: DirectLink };
    const servers = this.getServers();
    let isOpen = false;
    const attempt = pickFirst(
      servers.map((server) => (): Attempt<Opened> => {
        const { opened, close } = this.getDirectServer(server).open(
          this.formConnStr(server, target),
          () => local.destroyed
        );
        return {
          opened: opened.then(
            (link) => ({ server, link }),
            (err: Error) => {
              // that is final for this server, but another one may work
              const isRefused = err instanceof RefusedError;
              throw isRefused || !(err instanceof FinalError)
                ? err
                : new Error(err.message);
            }
          ),
          close,
        };
      }),
      SERVER_HEAD_START
    );
    // (once it is open, it closes after what is left was sent)
    local.on("close", () => isOpen || attempt.close());

    try {
      const { server, link } = await attempt.opened;
      isOpen = true;
      this.setServer(server, link.protocol);
      if (link.via instanceof MuxSession) attachSession(link.via);
      else attachTunnel(link.via);
    } catch (err) {
      if (local.destroyed) return;
      if (err instanceof AllFailed) this.reportFailure(servers, err.errors);
      local.destroy();
    }
  };

  reportFailure = (servers: string[], errors: Error[]) => {
    const all = parseServers(this.options.server);
    const failures = errors.map(({ message }, i) => ({
      index: all.indexOf(servers[i]),
      error: message,
    }));
    const end = { opened: false, received: false, code: 0, reason: "" };
    const isBlocked = errors.some((err) => err instanceof BlockedError);
    this.handleEnd(
      { ...end, failures },
      isBlocked ? " Bridge mode may still work." : ""
    );
  };

  /** The servers in the order to try them: first the one that worked. */
  getServers = () => {
    const servers = parseServers(this.options.server);
    const { server } = this.meta;
    return servers.includes(server)
      ? [server, ...servers.filter((other) => other !== server)]
      : servers;
  };

  getDirectServer = (url: string) => {
    const { direct } = this.meta;
    const { protocol, proxy } = this.options;
    const server =
      direct.get(url) ||
      new DirectServer({
        protocol,
        proxy: typeof proxy === "function" ? proxy(url) : proxy,
        sharedConnStr: this.formSharedConnStr(url),
        unlock: (link, use) => this.unlock(link, MUX_REQUEST, use),
        onEnd: (end) => this.handleEnd(end),
      });
    direct.set(url, server);
    return server;
  };

  /** What to connect a server with. */
  getChoice = (server: string) => {
    if (this.meta.mode === "direct") return this.getDirectServer(server).choice;
    const { choices } = this.meta;
    const choice =
      choices.get(server) || new ProtocolChoice(this.options.protocol);
    choices.set(server, choice);
    return choice;
  };

  /** Remember what works. */
  setServer = (server: string, protocol: Protocol) => {
    const isNewProtocol = this.getChoice(server).set(protocol);
    if (!isNewProtocol && this.meta.server === server) return;
    this.meta.server = server;
    this.logger.info(`connected to ${server} with: ${protocol}`);
    this.meta.direct.forEach((other, url) => {
      if (url !== server || protocol !== "http") other.release();
    });
    this.options.onProtocol?.(protocol, server);
  };

  formConnStr = (server: string, target: string) =>
    this.options.secret === undefined
      ? formConnStr(server, target)
      : formAuthConnStr(server, target);

  formSharedConnStr = (server: string) =>
    this.options.secret === undefined
      ? formMuxConnStr(server)
      : formAuthConnStr(server, MUX_REQUEST);

  /** What the bridge requests, which is the same for every server. */
  formQuery = (target?: string) => {
    const connStr =
      target === undefined
        ? this.formSharedConnStr("")
        : this.formConnStr("", target);
    return connStr.slice(connStr.indexOf("?") + 1);
  };

  /** Browsers allow 6 requests at the same time to a server, and a link needs 5. */
  countLinks = () => (this.getChoice(this.getServers()[0]).isHttp() ? 1 : LINKS);

  handleEnd = (end: LinkEnd, advice = "") => {
    const servers = parseServers(this.options.server);
    const problem = explainEnd(end, { ...this.options, servers });
    if (problem) this.setProblem(problem + advice);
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
    query: string,
    isShared: boolean,
    attach: PendingTunnel["attach"]
  ) => {
    const id = randomUUID();
    const tunnel = { query, isShared, attach };
    this.meta.bridge.pending.set(id, tunnel);
    this.sendRequest(id, tunnel);
    return id;
  };

  getBridgeProtocol = (server: string): ProtocolOption => {
    const choice = this.getChoice(server);
    return choice.isHttp() && !choice.isRecheckDue() ? "http" : choice.option;
  };

  sendRequest = (id: string, { query, isShared }: PendingTunnel) => {
    const { ctrl } = this.meta.bridge;
    if (!ctrl) {
      this.logger.info("waiting for the bridge...");
      return;
    }
    const servers = parseServers(this.options.server);
    const ctrlData: BridgeCtrlData = {
      type: "connect",
      data: {
        id,
        query,
        servers: this.getServers().map((server) => ({
          index: servers.indexOf(server),
          protocol: isShared ? this.getBridgeProtocol(server) : "websocket",
        })),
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
      const { hostname, origin } = this.options.bridge ?? {};
      if (isOwnPage(req, hostname, origin)) {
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
        if (report.type === "open") {
          const { index, protocol } = report.data;
          const server = parseServers(this.options.server)[index];
          if (server) this.setServer(server, protocol);
        }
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

  /** Tells the page which tunnel servers to connect. */
  serverHandler: RequestHandler = (req, res) => {
    const { hostname, origin } = this.options.bridge ?? {};
    if (!isOwnAddress(req, hostname, origin)) {
      this.logger.error(`refused to answer ${req.headers.host}`);
      res.sendStatus(403);
      return;
    }
    const info: ServerInfo = {
      tunnelUrls: parseServers(this.options.server).map(formTunnelUrl),
      query: this.formQuery(),
    };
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
      // whoever reaches the bridge can take it over, so don't invite others
      hostname: opt.hostname || "127.0.0.1",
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
    this.meta.direct.forEach((server) => server.close());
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
    if (typeof opt.proxy === "string") parseProxy(opt.proxy);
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
          this.requestTunnel(this.formQuery(), true, (tunnel) =>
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
