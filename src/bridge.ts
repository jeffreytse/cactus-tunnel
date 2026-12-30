import { openSocketStream, SocketStream } from "./socket-stream";
import { fixAddress } from "./utils";

const logger = {
  info: (msg: string) => console.log(`[cactus-tunnel:bridge] INFO ${msg}`),
  error: (msg: string) => console.error(`[cactus-tunnel:bridge] ERROR ${msg}`),
};

/** Asks the bridge to connect the tunnel server to `/data?id=<id>`. */
export type BridgeCtrlData = {
  type: "connect";
  data: ConnectRequest;
};

type ConnectRequest = { id: string; connStr: string };

type BridgeStatus = "disconnected" | "waiting" | "connected";
type DataStatics = { send: number; recv: number };

type BridgeData = {
  status: BridgeStatus;
  statics: DataStatics;
};

export type CustomWindow = typeof window & { bridgeMeta: BridgeData };

// Chrome allows 255 WebSockets in total, and a connection takes two
const MAX_CONNECTIONS = 120;
// Chrome delays new WebSockets by seconds when about 16 or more are connecting
const MAX_CONNECTING = 5;

const bridge = {
  ctrl: null as WebSocket | null,
  /** Requests that wait for their turn */
  queue: [] as ConnectRequest[],
  connecting: 0,
  connections: 0,
  statics: { send: 0, recv: 0 } as DataStatics,
};

const getStatus = (): BridgeStatus => {
  if (bridge.ctrl?.readyState !== WebSocket.OPEN) return "disconnected";
  return bridge.connections > 0 ? "connected" : "waiting";
};

const count = (name: keyof DataStatics) =>
  new TransformStream<ArrayBuffer, ArrayBuffer>({
    transform: (chunk, controller) => {
      bridge.statics[name] += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });

// Every connection has its own pair of sockets, so that they can't mix, and a
// slow one doesn't hold up the others.
const relay = async (clientUrl: string, request: ConnectRequest) => {
  logger.info(`connecting to ${request.connStr}...`);
  bridge.connections++;
  bridge.connecting++;
  const client = openSocketStream(`${clientUrl}/data?id=${request.id}`);
  let server: SocketStream | undefined;
  try {
    let streams;
    try {
      server = openSocketStream(request.connStr);
      streams = await Promise.all([client.opened, server.opened]);
    } finally {
      bridge.connecting--;
      startNext(clientUrl);
    }
    const [local, remote] = streams;
    // Closing one direction closes the socket it writes to, which ends the
    // other. Don't cancel the source: that would drop what is still being sent.
    const options = { preventCancel: true };
    await Promise.allSettled([
      local.readable.pipeThrough(count("recv")).pipeTo(remote.writable, options),
      remote.readable.pipeThrough(count("send")).pipeTo(local.writable, options),
    ]);
    logger.info("tunnel closed!");
  } catch {
    logger.error("tunnel connection failed!");
  } finally {
    server?.close();
    // The client learns that the connection ended by this socket closing, so
    // let it open first if the tunnel server failed sooner.
    client.opened.then(
      () => client.close(),
      // The client still waits: try again, e.g. when other tabs use up the
      // sockets. A client that is gone also closes the ctrl tunnel.
      () => setTimeout(() => enqueue(clientUrl, request), 500)
    );
    bridge.connections--;
    startNext(clientUrl);
  }
};

const startNext = (clientUrl: string) => {
  while (
    bridge.connecting < MAX_CONNECTING &&
    bridge.connections < MAX_CONNECTIONS
  ) {
    const request = bridge.queue.shift();
    if (!request) return;
    relay(clientUrl, request);
  }
};

const enqueue = (clientUrl: string, request: ConnectRequest) => {
  if (!bridge.ctrl) return;
  bridge.queue.push(request);
  startNext(clientUrl);
};

const connectToClient = (clientUrl: string) => {
  logger.info(`connect to client...`);
  const ctrl = new WebSocket(`${clientUrl}/ctrl`);
  bridge.ctrl = ctrl;
  ctrl.onopen = () => logger.info("client ctrl tunnel connected!");
  ctrl.onerror = () => logger.error("client ctrl tunnel error!");
  ctrl.onclose = () => {
    bridge.ctrl = null;
    // the client asks again for what it still needs
    bridge.queue = [];
    logger.info("client ctrl tunnel closed!");
  };
  ctrl.onmessage = (event) => {
    const { type, data }: BridgeCtrlData = JSON.parse(event.data);
    if (type !== "connect") return;
    enqueue(clientUrl, data);
  };
};

const keepConnected = (clientUrl: string) => {
  if (!bridge.ctrl) connectToClient(clientUrl);
  setTimeout(() => keepConnected(clientUrl), 500);
};

const updateBridgeMeta = () => {
  const bridgeMeta: BridgeData = {
    status: getStatus(),
    statics: { ...bridge.statics },
  };
  (window as CustomWindow).bridgeMeta = bridgeMeta;
  setInterval(() => {
    bridgeMeta.status = getStatus();
    Object.assign(bridgeMeta.statics, bridge.statics);
  }, 500);
};

export const createBridge = (clientUrl: string): void => {
  const hasWebSocket = "WebSocket" in window;

  if (!hasWebSocket) {
    alert("Browser doesn't support WebSocket!");
    return;
  }

  keepConnected(fixAddress(clientUrl));
  updateBridgeMeta();
};
