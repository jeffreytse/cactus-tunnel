import { createConnection } from "net";
import http from "http";
import { assignDeep, parseConnStr } from "./utils";
import { createLogger, LoggerOptions } from "./logger";
import {
  closeTunnelStream,
  createTunnelStream,
  createWebServer,
  HostAddressInfo,
  WebServer,
  WebSocketHandler,
  logger as coreLogger,
} from "./core";
import winston from "winston";

type ServerOptions = {
  listen: HostAddressInfo;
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

    const tunnelInfo = parseConnStr(req.url || "");

    if (!tunnelInfo) {
      this.logger.error("invalid tunnel info!");
      ws.close();
      return;
    }

    // convert client ws instance to stream
    const client = createTunnelStream(ws);

    this.logger.info(
      "connecting to remote target: " +
        tunnelInfo.hostname +
        ":" +
        tunnelInfo.port
    );

    const remote = createConnection(tunnelInfo.port, tunnelInfo.hostname);
    remote.setNoDelay(true);
    remote.setKeepAlive(true, 30000);

    client
      .on("error", (err?: Error) => {
        if (err) this.logger.error(err.message);
      })
      .on("close", () => {
        remote.end(() => remote.destroy());
        this.logger.info("client connection closed!");
      });

    remote
      .on("error", (err?: Error) => {
        if (err) this.logger.error(err.message);
      })
      .on("close", () => {
        closeTunnelStream(client);
        this.logger.info("remote connection closed!");
      });

    client.pipe(remote);
    remote.pipe(client);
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
