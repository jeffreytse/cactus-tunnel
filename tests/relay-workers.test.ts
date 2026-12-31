import { describe, expect, test } from "@jest/globals";
import { WorkerEvent, WorkerRequest } from "../src/relay-worker";
import { RelayWorkers } from "../src/relay-workers";

class FakeWorker {
  static all: FakeWorker[] = [];
  requests: WorkerRequest[] = [];
  terminated = false;
  onmessage?: (event: { data: WorkerEvent }) => void;
  onerror?: () => void;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage = (request: WorkerRequest) => this.requests.push(request);
  terminate = () => (this.terminated = true);
  emit = (data: WorkerEvent) => this.onmessage?.({ data });
}

const create = () => {
  FakeWorker.all = [];
  return new RelayWorkers(() => new FakeWorker() as unknown as Worker);
};
// nothing listens on this port
const job = {
  dataUrl: "ws://127.0.0.1:1",
  servers: [{ url: "ws://127.0.0.1:1", protocol: "websocket" as const }],
};

describe("relay workers", () => {
  test("spread the relays over four workers", () => {
    const relays = create();
    for (let i = 0; i < 8; i++) relays.start(job);
    expect(FakeWorker.all.map((worker) => worker.requests.length)).toEqual([
      2, 2, 2, 2,
    ]);
  });

  test("report progress and add up what was relayed", async () => {
    const relays = create();
    const relay = relays.start(job);
    const [worker] = FakeWorker.all;
    const { id } = worker.requests[0];
    const used = { index: 1, protocol: "http" as const };
    worker.emit({ type: "connected", id, used });
    expect(await relay.connected).toEqual(used);
    worker.emit({ type: "statics", statics: { send: 1, recv: 2 } });
    worker.emit({ type: "statics", statics: { send: 10, recv: 20 } });
    worker.emit({ type: "done", id, retry: false });
    expect(await relay.done).toEqual({ retry: false });
    expect(relays.statics).toEqual({ send: 11, recv: 22 });
  });

  test("pass on the ticks of the workers", () => {
    const relays = create();
    let ticks = 0;
    relays.onTick = () => ticks++;
    relays.start(job);
    FakeWorker.all[0].emit({ type: "tick" });
    expect(ticks).toBe(1);
  });

  test("a broken worker makes everything run in the page", async () => {
    const relays = create();
    const running = [relays.start(job), relays.start(job)];
    FakeWorker.all[0].onerror?.();
    for (const relay of running) {
      await relay.connected;
      expect(await relay.done).toEqual({ retry: true });
    }
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);

    expect(await relays.start(job).done).toEqual({ retry: true });
    expect(FakeWorker.all).toHaveLength(2);
  });

  test("run in the page if workers can't be created", async () => {
    const relays = new RelayWorkers(() => {
      throw new Error("no workers");
    });
    expect(await relays.start(job).done).toEqual({ retry: true });
  });
});
