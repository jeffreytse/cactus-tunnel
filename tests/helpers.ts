import http from "http";
import net from "net";
import Client from "../src/client";
import { ProtocolOption } from "../src/protocol";
import Server from "../src/server";
import { sleep } from "../src/utils";

export const HOST = "127.0.0.1";

export const portOf = (server: net.Server | http.Server): number =>
  (server.address() as net.AddressInfo).port;

export const waitFor = async (
  condition: () => boolean | Promise<boolean>,
  description: string,
  timeout = 10000
): Promise<void> => {
  const deadline = Date.now() + timeout;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${description}`);
    }
    await sleep(20);
  }
};

export type TcpTarget = {
  port: number;
  sockets: Set<net.Socket>;
  close: () => Promise<void>;
};

/** Start a TCP target on a free port. It echoes unless a handler is given. */
export const startTarget = async (
  onConnection: (socket: net.Socket) => void = (socket) => socket.pipe(socket)
): Promise<TcpTarget> => {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    onConnection(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
  return {
    port: portOf(server),
    sockets,
    close: () =>
      new Promise((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};

/** Reserve a port that was free a moment ago. */
export const getFreePort = async (): Promise<number> => {
  const target = await startTarget();
  await target.close();
  return target.port;
};

export const startServer = (secret?: string): Promise<Server> =>
  new Promise((resolve) => {
    const server: Server = new Server({
      listen: { port: 0, hostname: HOST },
      secret,
      callback: () => resolve(server),
    });
  });

export const startClient = (
  serverPort: number,
  targetPort: number,
  bridge = false,
  secret?: string,
  protocol?: ProtocolOption
): Promise<Client> =>
  new Promise((resolve) => {
    const client: Client = new Client({
      listen: { port: 0, hostname: HOST },
      server: `ws://${HOST}:${serverPort}`,
      target: `${HOST}:${targetPort}`,
      secret,
      protocol,
      ...(bridge ? { bridge: { port: 0, hostname: HOST } } : {}),
      callback: () => resolve(client),
    });
  });

/** Something between the client and the server that gets in the way. */
export type Middlebox = {
  port: number;
  /** What it does with WebSockets */
  sockets: "pass" | "refuse" | "ignore";
  /** Hold every answer back until it is complete */
  holdsBack: boolean;
  /** Lose one of that many requests or answers */
  losesEvery: number;
  requests: number;
  upgrades: number;
  close: () => Promise<void>;
};

export const startMiddlebox = async (serverPort: number): Promise<Middlebox> => {
  const connections = new Set<net.Socket>();
  const pass = (req: http.IncomingMessage) =>
    http.request({
      host: HOST,
      port: serverPort,
      path: req.url,
      method: req.method,
      headers: req.headers,
      agent: false,
    });

  const web = http.createServer((req, res) => {
    const isLost = box.losesEvery > 0 && ++box.requests % box.losesEvery === 0;
    // before the server gets it, or only the answer
    if (isLost && box.requests % 2 === 0) {
      req.socket.destroy();
      return;
    }
    if (!box.losesEvery) box.requests++;
    const onward = pass(req);
    res.on("close", () => onward.destroy());
    onward.on("error", () => res.destroy());
    onward.on("response", (answer) => {
      answer.on("error", () => res.destroy());
      if (isLost) {
        res.writeHead(answer.statusCode || 0, answer.headers);
        answer.once("data", (data: Buffer) => {
          res.write(data.subarray(0, data.length / 2));
          setTimeout(() => res.destroy(), 20);
        });
        answer.on("end", () => res.destroy());
      } else if (box.holdsBack) {
        const chunks: Buffer[] = [];
        answer.on("data", (chunk) => chunks.push(chunk));
        answer.on("end", () => {
          res.writeHead(answer.statusCode || 0, answer.headers);
          res.end(Buffer.concat(chunks));
        });
      } else {
        res.writeHead(answer.statusCode || 0, answer.headers);
        res.flushHeaders();
        answer.pipe(res);
      }
    });
    req.pipe(onward);
  });
  web.on("connection", (socket) => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
  });
  web.on("upgrade", (req, socket: net.Socket) => {
    box.upgrades++;
    socket.on("error", () => socket.destroy());
    if (box.sockets === "ignore") return;
    if (box.sockets === "refuse") {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const onward = net.connect(serverPort, HOST, () => {
      const headers = Object.entries(req.headers).map(
        ([name, value]) => `${name}: ${value}\r\n`
      );
      onward.write(`GET ${req.url} HTTP/1.1\r\n${headers.join("")}\r\n`);
      onward.pipe(socket).pipe(onward);
    });
    onward.on("error", () => socket.destroy());
    socket.on("close", () => onward.destroy());
  });
  await new Promise<void>((resolve) => web.listen(0, HOST, resolve));

  const box: Middlebox = {
    port: portOf(web),
    sockets: "pass",
    holdsBack: false,
    losesEvery: 0,
    requests: 0,
    upgrades: 0,
    close: () =>
      new Promise((resolve) => {
        connections.forEach((socket) => socket.destroy());
        web.close(() => resolve());
      }),
  };
  return box;
};

export const clientPort = (client: Client): number =>
  portOf(client.meta.tcpServer as net.Server);

export const bridgePort = (client: Client): number =>
  portOf((client.app as NonNullable<Client["app"]>).server);

export const stop = (closable: Client | Server): Promise<void> =>
  new Promise((resolve, reject) =>
    closable.close((err) => (err ? reject(err) : resolve()))
  );

export const connect = (port: number): Promise<net.Socket> =>
  new Promise((resolve, reject) => {
    const socket: net.Socket = net.connect(port, HOST);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });

export const waitForClose = (socket: net.Socket): Promise<void> =>
  new Promise((resolve) => {
    if (socket.destroyed) return resolve();
    socket.resume();
    socket.once("close", () => resolve());
  });

/** Send a payload and collect the same number of bytes coming back. */
export const roundTrip = (
  socket: net.Socket,
  payload: Buffer
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("close", onClose);
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= payload.length) {
        cleanup();
        resolve(Buffer.concat(chunks));
      }
    };
    const onClose = () => {
      cleanup();
      reject(new Error(`closed after ${received}/${payload.length} bytes`));
    };
    socket.on("data", onData);
    socket.on("close", onClose);
    socket.write(payload);
  });
