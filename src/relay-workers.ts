import { Protocol } from "./protocol";
import {
  Relay,
  RelayJob,
  RelayResult,
  RelayStatics,
  startRelay,
} from "./relay";
import { WorkerEvent, WorkerRequest } from "./relay-worker";

const WORKERS = 4;

type Handlers = {
  connected: (protocol?: Protocol) => void;
  done: (result: RelayResult) => void;
};

/**
 * Relay in web workers, which is several times faster than in the page, and
 * goes on at full speed in a hidden tab. Without them, relay in the page.
 */
export class RelayWorkers {
  readonly statics: RelayStatics = { send: 0, recv: 0 };
  onTick?: () => void;
  private workers: Worker[] = [];
  private jobs = new Map<number, Handlers>();
  private lastId = 0;

  constructor(private createWorker?: () => Worker) {}

  start(job: RelayJob): Relay {
    const worker = this.getWorker(++this.lastId);
    if (!worker) return startRelay(job, this.statics);

    const id = this.lastId;
    const relay = {} as Relay;
    const handlers = {} as Handlers;
    relay.connected = new Promise((resolve) => (handlers.connected = resolve));
    relay.done = new Promise((resolve) => (handlers.done = resolve));
    this.jobs.set(id, handlers);
    const request: WorkerRequest = { id, ...job };
    worker.postMessage(request);
    return relay;
  }

  private getWorker(id: number): Worker | undefined {
    if (!this.createWorker) return;
    const index = id % WORKERS;
    if (!this.workers[index]) {
      try {
        this.workers[index] = this.createWorker();
      } catch {
        this.giveUp();
        return;
      }
      this.workers[index].onmessage = (event) => this.handle(event.data);
      this.workers[index].onerror = () => this.giveUp();
    }
    return this.workers[index];
  }

  private handle(event: WorkerEvent) {
    if (event.type === "tick") {
      this.onTick?.();
      return;
    }
    if (event.type === "statics") {
      this.statics.send += event.statics.send;
      this.statics.recv += event.statics.recv;
      return;
    }
    const handlers = this.jobs.get(event.id);
    handlers?.connected(
      event.type === "connected" ? event.protocol : undefined
    );
    if (event.type === "done") {
      this.jobs.delete(event.id);
      handlers?.done({ retry: event.retry, end: event.end });
    }
  }

  /** Have everything tried again in the page. */
  private giveUp() {
    this.createWorker = undefined;
    this.workers.forEach((worker) => worker.terminate());
    this.workers = [];
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    jobs.forEach(({ connected, done }) => {
      connected();
      done({ retry: true });
    });
  }
}
