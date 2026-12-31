import { LinkEnd } from "./link-end";
import { sleep } from "./utils";

/** A WebSocket as a pair of streams. Runs in the browser. */
export type SocketStream = {
  opened: Promise<{
    readable: ReadableStream<ArrayBuffer>;
    writable: WritableStream<ArrayBuffer>;
  }>;
  /** Complete once the socket closed */
  end: LinkEnd;
  close: () => void;
};

// Send more only while the browser holds less than this. The browser can only
// be polled for it, once per second in a hidden tab, so don't go too low.
const MAX_BUFFERED = 4 * 1024 * 1024;

/**
 * Open a WebSocket as streams. There is no way to stop the sender, so what is
 * received waits in memory until the other side takes it. WebSocketStream could,
 * but tabs of Chrome crash with it when a connection breaks during a transfer.
 */
export const openSocketStream = (url: string): SocketStream => {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const end: LinkEnd = { opened: false, received: false, code: 0, reason: "" };

  const readable = new ReadableStream<ArrayBuffer>({
    start: (controller) => {
      let ended = false;
      ws.onmessage = (event) => {
        end.received = true;
        if (!ended) controller.enqueue(event.data);
      };
      ws.onclose = (event) => {
        end.code = event.code;
        end.reason = event.reason;
        if (!ended) controller.close();
        ended = true;
      };
    },
    cancel: () => ws.close(),
  });

  const writable = new WritableStream<ArrayBuffer>({
    write: async (chunk) => {
      while (
        ws.readyState === WebSocket.OPEN &&
        ws.bufferedAmount > MAX_BUFFERED
      ) {
        await sleep(10);
      }
      if (ws.readyState !== WebSocket.OPEN) throw new Error("socket closed");
      ws.send(chunk);
    },
    close: () => ws.close(),
    abort: () => ws.close(),
  });

  return {
    opened: new Promise((resolve, reject) => {
      ws.onopen = () => {
        end.opened = true;
        resolve({ readable, writable });
      };
      ws.onerror = () => reject(new Error("socket error"));
    }),
    end,
    close: () => ws.close(),
  };
};
