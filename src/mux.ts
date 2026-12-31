import { Duplex } from "stream";

// Carries many streams over one link. A frame is a type, a stream id and a
// length, followed by that many bytes.
enum Frame {
  /** The first frame of the server, with the protocol version as id */
  Hello,
  /** Keeps the link alive */
  Ping,
  /** Opens a stream, with the target as payload */
  Open,
  Data,
  /** Allows the peer to send that many more bytes in a stream */
  Window,
  /** Nothing more is sent in a stream */
  End,
  /** A stream is gone, with the reason as payload if the target failed */
  Reset,
  /** A stream used up its window, and has to wait */
  Blocked,
}

const VERSION = 1;
const HEADER_SIZE = 9;
const MAX_PAYLOAD = 64 * 1024;
// What a stream may send before the receiver takes it. This bounds the memory
// of a stalled stream, but also the speed: to one window per round trip. So the
// window grows while the receiver keeps up.
const WINDOW = 4 * 1024 * 1024;
const MAX_WINDOW = 32 * 1024 * 1024;
const PING_INTERVAL = 10 * 1000;
const SILENCE_LIMIT = 30 * 1000;

export class MuxStream extends Duplex {
  /** Bytes this side may still send */
  credit = WINDOW;
  /** Bytes the peer may still send */
  allowance = WINDOW;
  outgoing: { chunk: Buffer; callback: () => void } | null = null;
  private window = WINDOW;
  private incoming: Buffer[] = [];
  private taken = 0;
  private wanted = false;
  private endSent = false;
  private endReceived = false;

  constructor(private session: MuxSession, readonly id: number) {
    super();
  }

  receive(chunk: Buffer) {
    this.incoming.push(chunk);
    if (this.wanted) this.deliver();
  }

  receiveEnd() {
    this.endReceived = true;
    if (this.wanted) this.deliver();
  }

  /** The peer waits, so let it send more unless it is the receiver's fault. */
  growWindow() {
    if (this.incoming.length > 0 || this.window >= MAX_WINDOW) return;
    this.session.allow(this, this.window);
    this.window *= 2;
  }

  /** Tell the peer why there will be no stream. It emits "refused" there. */
  refuse(reason: string) {
    this.session.forget(this, false, reason);
    this.destroy();
  }

  private deliver() {
    while (this.wanted) {
      const chunk = this.incoming.shift();
      if (!chunk) {
        if (this.endReceived) {
          this.wanted = false;
          this.push(null);
        }
        return;
      }
      this.taken += chunk.length;
      if (this.taken >= WINDOW / 4 && !this.endReceived) {
        this.session.allow(this, this.taken);
        this.taken = 0;
      }
      this.wanted = this.push(chunk);
    }
  }

  _read() {
    this.wanted = true;
    this.deliver();
  }

  _write(chunk: Buffer, _: string, callback: () => void) {
    this.outgoing = { chunk, callback };
    this.session.schedule(this);
  }

  _final(callback: () => void) {
    this.endSent = true;
    this.session.send(Frame.End, this.id);
    callback();
  }

  _destroy(err: Error | null, callback: (err: Error | null) => void) {
    this.incoming = [];
    this.outgoing = null;
    this.session.forget(this, this.endSent && this.endReceived);
    callback(err);
  }
}

export type MuxOptions = {
  /** Runs on the client once the server confirmed that it can multiplex */
  onReady?: () => void;
  /** Runs on the server for every stream that the client opens */
  onStream?: (stream: MuxStream, target: string) => void;
  onClose?: () => void;
};

export class MuxSession {
  private streams = new Map<number, MuxStream>();
  private queue = new Set<MuxStream>();
  private congested = false;
  private flushing = false;
  /** The start of a frame, until the rest of it arrives */
  private partial: Buffer[] = [];
  private partialSize = 0;
  private neededSize = HEADER_SIZE;
  private lastId = 0;
  private lastReceived = Date.now();

  constructor(private link: Duplex, private options: MuxOptions) {
    const ping = setInterval(() => {
      if (Date.now() - this.lastReceived > SILENCE_LIMIT) link.destroy();
      else this.send(Frame.Ping);
    }, PING_INTERVAL);
    ping.unref();

    link
      // it also closes, which is all that matters here
      .on("error", () => undefined)
      .on("data", (data: Buffer) => this.receive(data))
      .on("drain", () => {
        this.congested = false;
        this.flush();
      })
      .on("end", () => link.end())
      .on("close", () => {
        clearInterval(ping);
        this.streams.forEach((stream) => stream.destroy());
        options.onClose?.();
      });

    if (options.onStream) this.send(Frame.Hello, VERSION);
  }

  get size() {
    return this.streams.size;
  }

  open(target: string): Duplex {
    const stream = new MuxStream(this, ++this.lastId);
    this.streams.set(stream.id, stream);
    this.send(Frame.Open, stream.id, Buffer.from(target));
    return stream;
  }

  close() {
    this.link.destroy();
  }

  send(type: Frame, id = 0, payload = Buffer.alloc(0)) {
    if (!this.link.writable) return;
    const frame = Buffer.allocUnsafe(HEADER_SIZE + payload.length);
    frame.writeUInt8(type, 0);
    frame.writeUInt32BE(id, 1);
    frame.writeUInt32BE(payload.length, 5);
    payload.copy(frame, HEADER_SIZE);
    if (!this.link.write(frame)) this.congested = true;
  }

  allow(stream: MuxStream, bytes: number) {
    stream.allowance += bytes;
    const payload = Buffer.allocUnsafe(4);
    payload.writeUInt32BE(bytes);
    this.send(Frame.Window, stream.id, payload);
  }

  forget(stream: MuxStream, ended: boolean, reason = "") {
    this.queue.delete(stream);
    if (this.streams.delete(stream.id) && !ended) {
      this.send(Frame.Reset, stream.id, Buffer.from(reason));
    }
  }

  schedule(stream: MuxStream) {
    this.queue.add(stream);
    this.flush();
  }

  /** Let the streams take turns, so that a busy one doesn't block the rest. */
  private flush() {
    // sending and the callbacks can lead back here
    if (this.flushing) return;
    this.flushing = true;
    while (!this.congested) {
      const [stream] = this.queue;
      if (!stream) break;
      this.queue.delete(stream);

      const { outgoing } = stream;
      const size = Math.min(
        outgoing?.chunk.length || 0,
        stream.credit,
        MAX_PAYLOAD
      );
      // continues with the next Window frame
      if (!outgoing || (size === 0 && outgoing.chunk.length > 0)) continue;

      stream.credit -= size;
      const isBlocked = stream.credit === 0;
      this.send(Frame.Data, stream.id, outgoing.chunk.subarray(0, size));
      if (isBlocked) this.send(Frame.Blocked, stream.id);
      if (size < outgoing.chunk.length) {
        outgoing.chunk = outgoing.chunk.subarray(size);
        this.queue.add(stream);
      } else {
        stream.outgoing = null;
        outgoing.callback();
      }
    }
    this.flushing = false;
  }

  private receive(data: Buffer) {
    this.lastReceived = Date.now();
    this.partial.push(data);
    this.partialSize += data.length;
    // joining the pieces only once keeps frames in many pieces cheap
    if (this.partialSize < this.neededSize) return;

    let buffer =
      this.partial.length > 1 ? Buffer.concat(this.partial) : this.partial[0];
    this.neededSize = HEADER_SIZE;
    while (buffer.length >= HEADER_SIZE && !this.link.destroyed) {
      const length = buffer.readUInt32BE(5);
      if (length > MAX_PAYLOAD) {
        this.close();
        return;
      }
      const end = HEADER_SIZE + length;
      if (buffer.length < end) {
        this.neededSize = end;
        break;
      }
      this.handle(
        buffer.readUInt8(0),
        buffer.readUInt32BE(1),
        buffer.subarray(HEADER_SIZE, end)
      );
      buffer = buffer.subarray(end);
    }
    this.partial = buffer.length > 0 ? [buffer] : [];
    this.partialSize = buffer.length;
  }

  private handle(type: Frame, id: number, payload: Buffer) {
    if (type === Frame.Hello) {
      if (id === VERSION) this.options.onReady?.();
      else this.close();
      return;
    }

    if (type === Frame.Open) {
      // only clients open streams, and never twice
      if (!this.options.onStream || this.streams.has(id)) {
        this.close();
        return;
      }
      const stream = new MuxStream(this, id);
      this.streams.set(id, stream);
      this.options.onStream(stream, payload.toString());
      return;
    }

    // frames of a stream that was just closed here can still arrive
    const stream = this.streams.get(id);
    if (!stream) return;

    switch (type) {
      case Frame.Data:
        stream.allowance -= payload.length;
        if (stream.allowance < 0) this.close();
        else stream.receive(payload);
        break;
      case Frame.Window:
        if (payload.length !== 4) {
          this.close();
          return;
        }
        stream.credit += payload.readUInt32BE(0);
        if (stream.outgoing) this.schedule(stream);
        break;
      case Frame.Blocked:
        stream.growWindow();
        break;
      case Frame.End:
        stream.receiveEnd();
        break;
      case Frame.Reset:
        this.streams.delete(id);
        if (payload.length > 0) stream.emit("refused", payload.toString());
        stream.destroy();
        break;
    }
  }
}
