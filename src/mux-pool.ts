import { Duplex } from "stream";
import { MuxSession } from "./mux";

// Several links, so that a lost packet or a large transfer holds up only some
// of the streams
export const LINKS = 4;
// How long to do without after the server could not multiplex
const RETRY_DELAY = 10 * 1000;

type Waiting = (session: MuxSession | null) => void;

/** Keeps links to the server open, ready to carry streams. */
export class MuxPool {
  private ready = new Set<MuxSession>();
  private opening = 0;
  private waiting: Waiting[] = [];
  private retryAt = 0;
  private closed = false;

  /** @param openLink passes on a link once it is there, however it ends up */
  constructor(
    private openLink: (use: (link: Duplex) => void) => void,
    /** Tells how many links to keep */
    private getLinks = () => LINKS
  ) {
    this.start();
  }

  /**
   * Get the least busy link, as soon as there is one. Without any, because the
   * server is older or unreachable, the callback gets null. That can be because
   * of an earlier try, unless there is no other way than a link.
   */
  acquire(callback: Waiting, isOnlyWay = false) {
    if (this.ready.size > 0) {
      callback([...this.ready].reduce((a, b) => (b.size < a.size ? b : a)));
    } else if (this.opening > 0) {
      this.waiting.push(callback);
    } else if (isOnlyWay && !this.closed) {
      this.waiting.push(callback);
      this.start();
    } else {
      if (Date.now() >= this.retryAt) this.start();
      callback(null);
    }
  }

  /** Tells if a stream uses a link, or waits for one. */
  isBusy() {
    return (
      this.opening > 0 || [...this.ready].some((session) => session.size > 0)
    );
  }

  close() {
    this.closed = true;
    this.ready.forEach((session) => session.close());
  }

  /** Try with one link, and open the others once that works. */
  private start() {
    if (this.closed || this.opening > 0) return;
    const missing = this.ready.size > 0 ? this.getLinks() - this.ready.size : 1;
    for (let i = 0; i < missing; i++) this.open();
  }

  private open() {
    this.opening++;
    this.openLink((link) => {
      if (this.closed) link.destroy();
      let isReady = false;
      const session = new MuxSession(link, {
        onReady: () => {
          if (isReady) return;
          isReady = true;
          this.opening--;
          this.ready.add(session);
          this.serve(session);
          this.start();
        },
        onClose: () => {
          if (isReady) {
            this.ready.delete(session);
            this.start();
            return;
          }
          this.opening--;
          if (this.ready.size === 0) {
            this.retryAt = Date.now() + RETRY_DELAY;
            this.serve(null);
          }
        },
      });
    });
  }

  private serve(session: MuxSession | null) {
    const { waiting } = this;
    this.waiting = [];
    waiting.forEach((callback) => callback(session));
  }
}
