import { randomBytes } from "crypto";
import { Request, Response } from "express";
import { Duplex } from "stream";
import {
  HttpEnd,
  HttpMessage,
  LOST,
  MAX_AHEAD,
  MAX_SEND,
} from "./http-message";

/** What a client may leave unconfirmed. Also limits the speed, to that much per
 * round trip. */
const MAX_UNCONFIRMED = 16 * 1024 * 1024;
const MAX_POLL = 4 * 1024 * 1024;
/** Close a link after that long without a request */
const SILENCE_LIMIT = 40 * 1000;
/** How long to be able to tell why a link ended */
const REMEMBER_TIME = 60 * 1000;

const answerEnd = (res: Response, status: number, end: HttpEnd) =>
  res.status(status).json(end);

/** The server's side of a link of plain HTTP requests. */
export class HttpSession extends Duplex {
  readonly id = randomBytes(24).toString("base64url");
  ending: HttpEnd = { code: LOST, reason: "" };
  /** What the client didn't confirm yet, and the offset where that starts */
  private unconfirmed: Buffer[] = [];
  private confirmed = 0;
  private written = 0;
  private continueWriting: (() => void) | null = null;
  private answer: { res: Response; from: number; poll: boolean } | null = null;

  private received = 0;
  /** Requests can overtake each other */
  private early = new Map<number, Buffer>();
  private continueReading: (() => void)[] = [];
  private silence: NodeJS.Timeout;

  constructor() {
    super();
    this.silence = setTimeout(() => this.destroy(), SILENCE_LIMIT);
    this.silence.unref();
  }

  /** End the link, and tell the client why. */
  refuse(code: number, reason: string) {
    this.ending = { code, reason };
    this.destroy();
  }

  /** Handle a request. Returns false if it makes no sense. */
  handle(message: HttpMessage, payload: Buffer, res: Response): boolean {
    this.silence.refresh();
    if (message.type === "receive") {
      if (!this.confirm(message.from)) return false;
      this.answerWith(res, message.from, message.poll === true);
      return true;
    }
    if (message.type === "send") {
      if (!this.confirm(message.got)) return false;
      return this.takeIn(message.at, payload, () => res.end());
    }
    return false;
  }

  private confirm(offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > this.written) {
      return false;
    }
    while (
      this.unconfirmed.length > 0 &&
      this.confirmed + this.unconfirmed[0].length <= offset
    ) {
      this.confirmed += (this.unconfirmed.shift() as Buffer).length;
    }
    if (this.written - this.confirmed <= MAX_UNCONFIRMED) {
      const callback = this.continueWriting;
      this.continueWriting = null;
      callback?.();
    }
    return true;
  }

  private answerWith(res: Response, from: number, poll: boolean) {
    // the client only asks again once it gave up on the last answer
    this.answer?.res.end();
    this.answer = { res, from, poll };
    res.on("close", () => {
      if (this.answer?.res === res) this.answer = null;
    });
    res.type("application/octet-stream");
    if (!poll) res.flushHeaders();
    this.flush();
  }

  private flush() {
    const { answer } = this;
    if (!answer || answer.from >= this.written) return;

    let offset = this.confirmed;
    const chunks: Buffer[] = [];
    let size = 0;
    for (const chunk of this.unconfirmed) {
      const next = offset + chunk.length;
      if (next > answer.from) {
        const part = chunk.subarray(Math.max(0, answer.from - offset));
        chunks.push(part);
        size += part.length;
        if (answer.poll && size >= MAX_POLL) break;
      }
      offset = next;
    }
    answer.from += size;
    if (answer.poll) {
      this.answer = null;
      answer.res.end(Buffer.concat(chunks));
    } else {
      chunks.forEach((chunk) => answer.res.write(chunk));
    }
  }

  private takeIn(at: number, payload: Buffer, done: () => void) {
    if (!Number.isSafeInteger(at) || at < 0) return false;
    // only confirms something
    if (payload.length === 0) {
      done();
      return true;
    }
    if (at > this.received) {
      if (at - this.received > MAX_AHEAD) return false;
      this.early.set(at, payload);
      done();
      return true;
    }
    let wantsMore = true;
    let next: Buffer | undefined = payload.subarray(this.received - at);
    while (next) {
      if (next.length > 0) {
        this.received += next.length;
        wantsMore = this.push(next);
      }
      next = this.early.get(this.received);
      this.early.delete(this.received);
    }
    if (wantsMore) done();
    else this.continueReading.push(done);
    return true;
  }

  _read() {
    const callbacks = this.continueReading;
    this.continueReading = [];
    callbacks.forEach((callback) => callback());
  }

  _write(chunk: Buffer, _: string, callback: () => void) {
    this.unconfirmed.push(chunk);
    this.written += chunk.length;
    if (this.written - this.confirmed <= MAX_UNCONFIRMED) callback();
    else this.continueWriting = callback;
    if (this.answer && !this.answer.poll) {
      this.answer.from = this.written;
      this.answer.res.write(chunk);
    } else this.flush();
  }

  _final(callback: () => void) {
    callback();
    this.destroy();
  }

  _destroy(err: Error | null, callback: (err: Error | null) => void) {
    clearTimeout(this.silence);
    this._read();
    if (this.answer?.poll) answerEnd(this.answer.res, 410, this.ending);
    else this.answer?.res.end();
    this.answer = null;
    this.unconfirmed = [];
    this.early.clear();
    callback(err);
  }
}

const readBody = async (req: Request) => {
  const limit = MAX_SEND + 1024;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // read on, or the client gets no answer, but not forever
    if (size > 8 * limit) break;
    if (size <= limit) chunks.push(chunk);
  }
  return size <= limit ? Buffer.concat(chunks) : null;
};

const parseMessage = (body: Buffer): HttpMessage | null => {
  try {
    return Object(JSON.parse(body.toString("utf8", 0, body.indexOf("\n"))));
  } catch {
    return null;
  }
};

/** All links of a server that are made of plain HTTP requests. */
export class HttpSessions {
  private sessions = new Map<string, HttpSession>();
  private ended = new Map<string, HttpEnd>();

  /** @param accept takes a new link, or returns why not */
  constructor(
    private accept: (req: Request, session: HttpSession) => HttpEnd | undefined
  ) {}

  handle = async (req: Request, res: Response) => {
    // The bridge page comes from the client, so to the browser this is another
    // website. This allows no more than WebSockets, which don't ask.
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    });
    const body = await readBody(req);
    const message = body && parseMessage(body);
    if (!body || !message) {
      res.status(body ? 400 : 413).end();
      return;
    }
    if (message.type === "open") {
      this.open(req, res);
      return;
    }

    const session = this.sessions.get(message.id);
    if (!session) {
      const end = this.ended.get(message.id) || { code: LOST, reason: "" };
      answerEnd(res, 410, end);
    } else if (message.type === "close") {
      session.destroy();
      res.end();
    } else if (
      !session.handle(message, body.subarray(body.indexOf("\n") + 1), res)
    ) {
      session.destroy();
      res.status(400).end();
    }
  };

  close() {
    this.sessions.forEach((session) => session.destroy());
  }

  private open(req: Request, res: Response) {
    const session = new HttpSession();
    const { id } = session;
    session.on("close", () => {
      this.sessions.delete(id);
      this.ended.set(id, session.ending);
      setTimeout(() => this.ended.delete(id), REMEMBER_TIME).unref();
    });
    const refusal = this.accept(req, session);
    if (refusal) {
      session.destroy();
      answerEnd(res, 403, refusal);
      return;
    }
    this.sessions.set(id, session);
    res.json({ id });
  }
}
