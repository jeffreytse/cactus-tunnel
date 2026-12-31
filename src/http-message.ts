// Plain HTTP requests as a link, for networks that don't let WebSockets pass.
// Everything is a POST to `/tunnel`, so nothing on the way answers from a cache
// or writes the id of a link into its log.
//
// Both directions count their bytes. Whoever sends keeps the bytes until the
// other side told that it has them, so a request that got lost is repeated.
// The body is a message in JSON, a line break, and the bytes to send.
export type HttpMessage =
  /** Starts a link, and answers with its id */
  | { type: "open" }
  /**
   * Answers with the bytes from an offset on. The answer goes on for as long as
   * it can, or ends with the first bytes when polling.
   */
  | { type: "receive"; id: string; from: number; poll: boolean }
  /** Brings bytes, and tells how many were received */
  | { type: "send"; id: string; at: number; got: number }
  | { type: "close"; id: string };

export type HttpOpened = { id: string };

/** Why the server ended a link, as with the close event of a WebSocket. */
export type HttpEnd = { code: number; reason: string };

/** Many proxies refuse bodies of more than 1 MB. */
export const MAX_SEND = 512 * 1024;
/** How many requests bring bytes at the same time. Browsers allow 6 in all. */
export const MAX_SENDING = 4;
/** How far requests may get ahead of one that got lost */
export const MAX_AHEAD = MAX_SENDING * MAX_SEND;

/** The link broke. */
export const LOST = 1006;
