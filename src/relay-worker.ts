import { Protocol } from "./protocol";
import { RelayJob, RelayResult, RelayStatics, startRelay } from "./relay";

export type WorkerRequest = RelayJob & { id: number };

export type WorkerEvent =
  | { type: "connected"; id: number; protocol?: Protocol }
  | ({ type: "done"; id: number } & RelayResult)
  /** What was relayed since the last time */
  | { type: "statics"; statics: RelayStatics }
  /** Every second, also while the page is hidden */
  | { type: "tick" };

const post = (event: WorkerEvent) =>
  (globalThis as unknown as Worker).postMessage(event);

const statics: RelayStatics = { send: 0, recv: 0 };

globalThis.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, ...job } = event.data;
  const relay = startRelay(job, statics);
  relay.connected.then((protocol) =>
    post({ type: "connected", id, protocol })
  );
  post({ type: "done", id, ...(await relay.done) });
};

setInterval(() => {
  if (statics.send + statics.recv === 0) return;
  post({ type: "statics", statics: { ...statics } });
  statics.send = 0;
  statics.recv = 0;
}, 250);

setInterval(() => post({ type: "tick" }), 1000);
