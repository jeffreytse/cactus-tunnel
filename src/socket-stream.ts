import { sleep } from "./utils";

/** A WebSocket as a pair of streams. Runs in the browser. */
export type SocketStream = {
  opened: Promise<{
    readable: ReadableStream<ArrayBuffer>;
    writable: WritableStream<ArrayBuffer>;
  }>;
  close: () => void;
};

type NativeSocketStream = new (url: string) => SocketStream;

// Send more only while the browser holds less than this. The browser can only
// be polled for it, once per second in a hidden tab, so don't go too low.
const MAX_BUFFERED = 4 * 1024 * 1024;

// Without WebSocketStream there is no way to stop the sender, so what is
// received waits in memory until the other side takes it.
const fromWebSocket = (url: string): SocketStream => {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";

  const readable = new ReadableStream<ArrayBuffer>({
    start: (controller) => {
      let ended = false;
      ws.onmessage = (event) => {
        if (!ended) controller.enqueue(event.data);
      };
      ws.onclose = () => {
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
      ws.onopen = () => resolve({ readable, writable });
      ws.onerror = () => reject(new Error("socket error"));
    }),
    close: () => ws.close(),
  };
};

/**
 * Open a WebSocket as streams. Where the browser has WebSocketStream, a slow
 * receiver slows down the sender, instead of filling the memory of the tab.
 */
export const openSocketStream = (url: string): SocketStream => {
  const Native = (globalThis as { WebSocketStream?: NativeSocketStream })
    .WebSocketStream;
  return Native ? new Native(url) : fromWebSocket(url);
};
