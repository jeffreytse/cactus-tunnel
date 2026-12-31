import { createConnection } from "net";
import http from "http";
import { Duplex } from "stream";
import { challengeClient, checkSecret } from "./auth";
import { REFUSED, TARGET_FAILED } from "./link-end";
import { MuxSession } from "./mux";
import {
  assignDeep,
  isMuxConnStr,
  MUX_REQUEST,
  parseAuthRequest,
  parseConnStr,
  parseTarget,
} from "./utils";
import { createLogger, LoggerOptions } from "./logger";
import {
  createTunnelStream,
  createWebServer,
  HostAddressInfo,
  joinTunnel,
  WebServer,
  WebSocketHandler,
  logger as coreLogger,
} from "./core";
import winston from "winston";
import WebSocket from "ws";

type ServerOptions = {
  listen: HostAddressInfo;
  /** Only serve clients that know it */
  secret?: string;
  logger?: LoggerOptions;
  callback?: (server: http.Server) => void;
};

export interface IServer {
  options: ServerOptions;
  logger: winston.Logger;
  app: WebServer | null;
  wsTunnelRequestHandler: WebSocketHandler;
  close(callback?: (err?: Error) => void): void;
  create(opt: ServerOptions): void;
}

class Server {
  options: ServerOptions = {
    listen: {
      port: -1,
    },
    logger: {
      level: "info",
      silent: true,
    },
  };

  logger = createLogger({ label: "cactus-tunnel:server" });

  app: WebServer | null = null;

  constructor(options: ServerOptions) {
    this.create(options);
  }

  wsTunnelRequestHandler: WebSocketHandler = (ws, req) => {
    const remoteIP = req.headers["x-forwarded-for"] || req.socket.remoteAddress;
    this.logger.info(`client request from: ${remoteIP}`);

    ws.on("error", (err: Error) => this.logger.error(err.message));

    const { secret } = this.options;
    const request = parseAuthRequest(req.url || "");
    if (secret === undefined && request === null) {
      this.serveOpenly(ws, req.url || "");
      return;
    }
    if (secret === undefined || request === null) {
      const side = secret === undefined ? "server" : "client";
      this.logger.error(`refused ${remoteIP}: the ${side} has no secret!`);
      ws.close(REFUSED, `the ${side} has no secret`);
      return;
    }

    const tunnel = createTunnelStream(ws);
    challengeClient(tunnel, secret, request, (isTrusted) => {
      if (!isTrusted) {
        this.logger.error(`refused ${remoteIP}: wrong secret!`);
        tunnel.on("error", () => undefined).resume();
        ws.close(REFUSED, "wrong secret");
        return;
      }
      if (request === MUX_REQUEST) this.serveMux(tunnel);
      else this.serveTarget(ws, tunnel, request);
    });
  };

  serveMux = (tunnel: Duplex) => {
    new MuxSession(tunnel, {
      onStream: (stream, target) =>
        this.connectToTarget(stream, parseTarget(target), (reason) =>
          stream.refuse(reason)
        ),
    });
  };

  serveTarget = (ws: WebSocket, tunnel: Duplex, target: string) =>
    this.connectToTarget(tunnel, parseTarget(target), (reason) =>
      ws.close(TARGET_FAILED, reason)
    );

  /** Serve a client without asking for a secret. */
  serveOpenly = (ws: WebSocket, url: string) => {
    if (isMuxConnStr(url)) {
      this.serveMux(createTunnelStream(ws));
      return;
    }

    this.connectToTarget(createTunnelStream(ws), parseConnStr(url), (reason) =>
      ws.close(TARGET_FAILED, reason)
    );
  };

  connectToTarget = (
    client: Duplex,
    target: { hostname: string; port: number } | undefined,
    /** Tells the client why the target can't be reached */
    refuse: (reason: string) => void
  ) => {
    client
      .on("error", (err: Error) => this.logger.error(err.message))
      .on("close", () => this.logger.info("client connection closed!"));

    if (!target) {
      this.logger.error("invalid tunnel info!");
      client.resume();
      refuse("not a valid <host>:<port>");
      return;
    }

    const { hostname, port } = target;
    this.logger.info(`connecting to remote target: ${hostname}:${port}`);

    let isConnected = false;
    const remote = createConnection(port, hostname);
    remote.setNoDelay(true);
    remote.setKeepAlive(true, 30000);
    remote
      .on("error", (err: NodeJS.ErrnoException) => {
        this.logger.error(err.message || `${err.code}`);
        // the code alone, as the message has the address behind a name
        if (!isConnected) refuse(err.code || "failed");
      })
      .on("connect", () => (isConnected = true))
      .on("close", () => this.logger.info("remote connection closed!"));

    joinTunnel(client, remote);
  };

  close = (callback?: (err?: Error) => void) => {
    this.logger.info("tunnel server is closing...");
    this.app?.server.close((err?: Error) => {
      this.logger.info("tunnel server closed!");
      this.app?.server.unref();
      callback && callback(err);
    });
  };

  create = (opt: ServerOptions) => {
    checkSecret(opt.secret);
    this.options = assignDeep(this.options, opt) as ServerOptions;

    if (this.options.logger?.level !== undefined) {
      this.logger.level = this.options.logger.level;
      coreLogger.level = this.options.logger.level;
    }
    if (this.options.logger?.silent !== undefined) {
      this.logger.silent = this.options.logger.silent;
      coreLogger.silent = this.options.logger.silent;
    }

    const app = createWebServer({
      ...opt.listen,
      callback: (server) => {
        const addressInfo = server?.address();
        if (typeof addressInfo !== "string") {
          this.logger.info(
            `Tunnel Server running at http://${addressInfo?.address}:${addressInfo?.port}`
          );
        }
        opt.callback && opt.callback(server);
      },
    });
    app.ws("/tunnel", this.wsTunnelRequestHandler);

    this.app = app;
  };
}

export default Server;
