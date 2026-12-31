/** How a WebSocket to the tunnel server ended, seen from the client's side. */
export type LinkEnd = {
  opened: boolean;
  /** Tells if anything arrived */
  received: boolean;
  /** Why it closed, or 0 if it was closed here */
  code: number;
  reason: string;
  /** Why it could not open. Browsers don't tell. */
  error?: string;
  /** The same for each server, if several were tried */
  failures?: { index: number; error?: string }[];
};

/** The client may not use the server, e.g. as the secrets differ. */
export const REFUSED = 1008;
/** The server could not reach the target. */
export const TARGET_FAILED = 1011;

/** Tell the user why a connection failed. Nothing if it simply ended. */
export const explainEnd = (
  end: LinkEnd,
  {
    servers,
    target,
    secret,
  }: { servers: string[]; target: string; secret?: string }
): string | undefined => {
  if (!end.opened) {
    const failures = end.failures || [{ index: 0, error: end.error }];
    return failures
      .map(({ index, error }) => {
        const why =
          error ||
          "the browser doesn't tell why. The server may be down, the network " +
            "may block it, or its certificate may not be trusted.";
        return `can't reach the tunnel server at ${servers[index]}: ${why}`;
      })
      .join(" Also, ");
  }
  if (end.code === REFUSED) return `refused by the tunnel server: ${end.reason}`;
  if (end.code === TARGET_FAILED) return explainTarget(target, end.reason);
  // closed on purpose, without the challenge that comes first
  const isClosed = end.code === 1000 || end.code === 1005;
  if (secret !== undefined && isClosed && !end.received) {
    return "the tunnel server did not ask for the secret: update it, as older versions don't know secrets";
  }
  return undefined;
};

export const explainTarget = (target: string, reason: string) =>
  `the tunnel server can't reach the target ${target}: ${reason}`;

/** Parts of a message come from elsewhere: keep it from controlling a terminal. */
export const toPrintable = (message: string) =>
  message.replace(/[^\x20-\x7e]/g, "?").slice(0, 1000);
