import express from "express";
import http from "http";
import { createServer, Server, Socket } from "net";
import path from "path";
import { Duplex } from "stream";
import WebSocket, { createWebSocketStream, WebSocketServer } from "ws";
import { createLogger } from "./logger";
import pkg from "../package.json";

export const logger = createLogger({
  label: "cactus-tunnel:core",
  silent: true,
});

export type HostAddressInfo = {
  port: number;
  hostname?: string;
};

export type WebServerOptions = HostAddressInfo & {
  callback?: (server: http.Server) => void;
};

export type TcpServerOptions = HostAddressInfo & {
  callback?: (server: Server) => void;
};

export type WebSocketHandler = (
  ws: WebSocket,
  req: http.IncomingMessage
) => void;

export type WebServer = express.Application & {
  server: http.Server;
  /** Handle the WebSocket connections to a path. */
  ws: (path: string, handler: WebSocketHandler) => void;
};

/**
 * Wrap a WebSocket in a stream. It stops reading from the network while the
 * other side of the tunnel can't keep up, so little is held in memory.
 */
export const createTunnelStream = (ws: WebSocket): Duplex =>
  createWebSocketStream(ws, { highWaterMark: 256 * 1024 });

/** Keep a proxy or firewall from closing a connection that is silent. */
export const keepAlive = (ws: WebSocket, interval = 10 * 1000) => {
  const timer = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, interval);
  timer.unref();
  ws.on("close", () => clearInterval(timer));
};

/** Close a tunnel stream once the data already written to it is sent. */
const closeTunnelStream = (stream: Duplex) => {
  // discard what still arrives, or the closing handshake is never read
  stream.unpipe();
  stream.resume();
  stream.end();
};

/** Carry the data of a socket through a tunnel, until either of them ends. */
export const joinTunnel = (tunnel: Duplex, socket: Socket) => {
  const closeSocket = () => socket.end(() => socket.destroy());
  tunnel.on("end", closeSocket).on("close", closeSocket);
  socket.on("close", () => closeTunnelStream(tunnel));
  tunnel.pipe(socket);
  socket.pipe(tunnel);
};

const routePath = (url = "/") =>
  url.split("?")[0].replace(/\/+$/, "").toLowerCase();

export const createWebServer = (opt: WebServerOptions): WebServer => {
  const app: express.Application = express();

  const wsHandlers = new Map<string, WebSocketHandler>();

  // serve static files
  app.use(express.static(path.join(__dirname, "../public")));

  // set route for version
  app.get("/version", (_, res) => {
    logger.info("request version");
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        name: pkg.name,
        version: pkg.version,
      })
    );
  });

  const cb = () => {
    opt.callback && opt.callback(server);
  };

  const server = opt.hostname
    ? app.listen(opt.port, opt.hostname, cb)
    : app.listen(opt.port, cb);

  const wsServer = new WebSocketServer({ server, perMessageDeflate: false });
  // the http server already reports its own errors
  wsServer.on("error", () => undefined);
  wsServer.on("connection", (ws, req) => {
    const handler = wsHandlers.get(routePath(req.url));
    if (handler) {
      handler(ws, req);
      return;
    }
    ws.on("error", (err) => logger.error(err.message));
    ws.close();
  });

  return Object.assign(app, {
    server,
    ws: (route: string, handler: WebSocketHandler) => {
      wsHandlers.set(routePath(route), handler);
    },
  });
};

export const createTcpServer = (opt: TcpServerOptions) => {
  const server = createServer();
  server.listen(opt.port, opt.hostname, () => {
    opt.callback && opt.callback(server);
  });
  return server;
};
