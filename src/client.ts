import { RequestHandler } from "express";
import { randomUUID } from "crypto";
import { Server, Socket } from "net";
import { Duplex } from "stream";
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
import { BridgeCtrlData } from "./bridge";
import { MuxPool } from "./mux-pool";
import { isOwnPage } from "./origin";
import {
  sleep,
  assignDeep,
  formConnStr,
  formMuxConnStr,
  fixAddress,
} from "./utils";
import { createLogger, LoggerOptions } from "./logger";
import net from "net";
import open from "open";
import winston from "winston";

type ClientOptions = {
  listen: HostAddressInfo;
  server: string;
  target: string;
  bridge?: HostAddressInfo;
  logger?: LoggerOptions;
  callback?: (server?: net.Server) => void;
};

type PendingTunnel = {
  connStr: string;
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
    /** Links that carry many connections, if the server supports it */
    pool: MuxPool | null;
  };
  mode: "direct" | "bridge";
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
      pool: null,
    },
    mode: "direct",
  };

  constructor(options: ClientOptions) {
    this.create(options);
  }

  tcpConnectionHandler = (local: Socket) => {
    this.logger.info("new client connection...");
    this.meta.clients.push(local);
    local.setNoDelay(true);
    local.setKeepAlive(true, 30000);

    const connStr = formConnStr(this.options.server, this.options.target);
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
      joinTunnel(remote, local);
    };

    const { pool } = this.meta.bridge;
    if (!pool) {
      const ws = new WebSocket(connStr, { perMessageDeflate: false });
      attach(createTunnelStream(ws));
      return;
    }

    pool.acquire((session) => {
      if (local.destroyed) return;
      if (session) {
        attach(session.open(fixAddress(this.options.target)));
        return;
      }
      const id = this.requestTunnel(connStr, attach);
      local.on("close", () => this.meta.bridge.pending.delete(id));
    });
  };

  /** Have the bridge open a data tunnel, now or once it is connected. */
  requestTunnel = (connStr: string, attach: PendingTunnel["attach"]) => {
    const id = randomUUID();
    this.meta.bridge.pending.set(id, { connStr, attach });
    this.sendRequest(id, connStr);
    return id;
  };

  sendRequest = (id: string, connStr: string) => {
    const { ctrl } = this.meta.bridge;
    if (!ctrl) {
      this.logger.info("waiting for the bridge...");
      return;
    }
    const ctrlData: BridgeCtrlData = { type: "connect", data: { id, connStr } };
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

    this.logger.info("bridge ctrl tunnel connected!");
    bridge.pending.forEach(({ connStr }, id) => this.sendRequest(id, connStr));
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
    app.get("/", this.pageHandler);
    return app;
  };

  close = (callback?: (err?: Error) => void) => {
    this.logger.info("tunnel client is closing...");
    // the web server waits for its open connections
    this.meta.bridge.pool?.close();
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
      this.meta.bridge.pool = new MuxPool((use) =>
        this.requestTunnel(formMuxConnStr(this.options.server), use)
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
