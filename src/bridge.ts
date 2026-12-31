import { Check, checkServer } from "./check";
import { LinkEnd } from "./link-end";
import { ProtocolOption } from "./protocol";
import { RelayStatics } from "./relay";
import { RelayWorkers } from "./relay-workers";
import { LinkUsed } from "./server-link";
import { fixAddress } from "./utils";

const logger = {
  info: (msg: string) => console.log(`[cactus-tunnel:bridge] INFO ${msg}`),
  error: (msg: string) => console.error(`[cactus-tunnel:bridge] ERROR ${msg}`),
};

export type BridgeCtrlData =
  /**
   * Asks the bridge to connect a tunnel server to `/data?id=<id>`. It can't
   * bring an address: the page asks for those itself.
   */
  | { type: "connect"; data: ConnectRequest }
  /** Why connections fail, to show it. Empty once one works. */
  | { type: "problem"; data: string };

/**
 * Tells the client how a connection to a tunnel server was made, or ended. Both
 * have the position of the server in the list that the page got.
 */
export type BridgeReport =
  | { type: "open"; data: LinkUsed }
  | { type: "end"; data: LinkEnd };

type ConnectRequest = {
  id: string;
  query: string;
  /** In the order to try them, by their position in the list of the page */
  servers: { index: number; protocol: ProtocolOption }[];
};

/** What the page gets from `/server`. */
export type ServerInfo = {
  tunnelUrls: string[];
  /** Requests something that every server answers, to check the way to it */
  query: string;
};

type BridgeStatus = "disconnected" | "waiting" | "connected";

type BridgeData = {
  status: BridgeStatus;
  statics: RelayStatics;
  /** Why connections fail, if they do */
  problem: string;
  /** Find out what gets through to each of the servers */
  check: () => Promise<Check[]>;
};

export type CustomWindow = typeof window & {
  bridgeMeta: BridgeData;
  /** Set by the page, as only its bundler knows where the worker is */
  createRelayWorker?: () => Worker;
};

// Chrome allows 255 WebSockets in total, and a connection takes two
const MAX_CONNECTIONS = 120;
// Chrome delays new WebSockets by seconds when about 16 or more are connecting
const MAX_CONNECTING = 5;

const RECONNECT_DELAY = 500;

const bridge = {
  ctrl: null as WebSocket | null,
  /** The tunnel servers of the client */
  servers: { tunnelUrls: [], query: "" } as ServerInfo,
  isAsking: false,
  triedAt: 0,
  /** Requests that wait for their turn */
  queue: [] as ConnectRequest[],
  connecting: 0,
  connections: 0,
  problem: "",
  relays: new RelayWorkers(),
};

const getStatus = (): BridgeStatus => {
  if (bridge.ctrl?.readyState !== WebSocket.OPEN) return "disconnected";
  return bridge.connections > 0 ? "connected" : "waiting";
};

const report = (message: BridgeReport) => {
  if (bridge.ctrl?.readyState === WebSocket.OPEN) {
    bridge.ctrl.send(JSON.stringify(message));
  }
};

// Every request has its own pair of sockets, so that they can't mix
const relay = async (clientUrl: string, request: ConnectRequest) => {
  const { tunnelUrls } = bridge.servers;
  const servers = request.servers.filter(({ index }) => index in tunnelUrls);
  logger.info(`connecting to ${tunnelUrls.join(" or ")}...`);
  bridge.connections++;
  bridge.connecting++;
  const { connected, done } = bridge.relays.start({
    dataUrl: `${clientUrl}/data?id=${request.id}`,
    servers: servers.map(({ index, protocol }) => ({
      url: `${tunnelUrls[index]}?${request.query}`,
      protocol,
    })),
  });

  const used = await connected;
  // from the position in the request to the one in the list
  const locate = <T extends { index: number }>(item: T) => ({
    ...item,
    index: servers[item.index].index,
  });
  if (used) report({ type: "open", data: locate(used) });
  bridge.connecting--;
  startNext(clientUrl);

  const { retry, end } = await done;
  bridge.connections--;
  startNext(clientUrl);
  logger.info("tunnel closed!");
  if (end && !retry) {
    const failures = end.failures?.map(locate);
    report({ type: "end", data: { ...end, failures } });
  }
  // The client still waits: try again, e.g. when other tabs use up the
  // sockets. A client that is gone also closes the ctrl tunnel.
  if (retry) setTimeout(() => enqueue(clientUrl, request), 500);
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

// Every time, as another client can be there after the page lost the last one
const askForServers = async (clientUrl: string) => {
  const url = `${clientUrl.replace(/^ws/, "http")}/server`;
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`the client answered ${response.status}`);
  const info: ServerInfo = await response.json();
  return info;
};

const connectToClient = async (clientUrl: string) => {
  logger.info(`connect to client...`);
  bridge.isAsking = true;
  try {
    bridge.servers = await askForServers(clientUrl);
  } catch {
    // tried again soon
    logger.error("client can't be reached!");
    return;
  } finally {
    bridge.isAsking = false;
  }
  const ctrl = new WebSocket(`${clientUrl}/ctrl`);
  bridge.ctrl = ctrl;
  ctrl.onopen = () => logger.info("client ctrl tunnel connected!");
  ctrl.onerror = () => logger.error("client ctrl tunnel error!");
  ctrl.onclose = () => {
    bridge.ctrl = null;
    // the client asks again for what it still needs
    bridge.queue = [];
    logger.info("client ctrl tunnel closed!");
    keepConnected(clientUrl);
  };
  ctrl.onmessage = (event) => {
    const message: BridgeCtrlData = JSON.parse(event.data);
    if (message.type === "connect") enqueue(clientUrl, message.data);
    if (message.type === "problem") bridge.problem = message.data;
  };
};

const keepConnected = (clientUrl: string) => {
  if (bridge.ctrl || bridge.isAsking) return;
  if (Date.now() - bridge.triedAt < RECONNECT_DELAY) return;
  bridge.triedAt = Date.now();
  connectToClient(clientUrl);
};

/**
 * Browsers run the timers of a hidden page only once per second, and later once
 * per minute. So also go by the timers of the workers, and by the page waking up.
 */
const watchConnection = (clientUrl: string) => {
  const check = () => keepConnected(clientUrl);
  check();
  setInterval(check, RECONNECT_DELAY);
  bridge.relays.onTick = check;
  if (typeof document === "undefined") return;
  document.addEventListener("visibilitychange", check);
  document.addEventListener("resume", check);
};

const updateBridgeMeta = () => {
  const bridgeMeta: BridgeData = {
    status: getStatus(),
    statics: { ...bridge.relays.statics },
    problem: bridge.problem,
    check: () => {
      const { tunnelUrls, query } = bridge.servers;
      return Promise.all(tunnelUrls.map((url) => checkServer(url, query)));
    },
  };
  (window as CustomWindow).bridgeMeta = bridgeMeta;
  setInterval(() => {
    bridgeMeta.status = getStatus();
    bridgeMeta.problem = bridge.problem;
    Object.assign(bridgeMeta.statics, bridge.relays.statics);
  }, 500);
};

export const createBridge = (clientUrl: string): void => {
  const hasWebSocket = "WebSocket" in window;

  if (!hasWebSocket) {
    alert("Browser doesn't support WebSocket!");
    return;
  }

  bridge.relays = new RelayWorkers((window as CustomWindow).createRelayWorker);
  watchConnection(fixAddress(clientUrl));
  updateBridgeMeta();
};
