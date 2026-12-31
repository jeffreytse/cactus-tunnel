import { LinkEnd } from "./link-end";
import { Protocol, ProtocolOption } from "./protocol";
import { openServerLink, ServerLink } from "./server-link";
import { openSocketStream } from "./socket-stream";

/** What to connect: the data tunnel of the client, and the tunnel server. */
export type RelayJob = {
  dataUrl: string;
  connStr: string;
  protocol: ProtocolOption;
};

export type RelayStatics = { send: number; recv: number };

export type RelayResult = {
  /** The client never noticed, so it has to be tried again */
  retry: boolean;
  /** How the socket to the tunnel server ended */
  end?: LinkEnd;
};

export type Relay = {
  /** Settles once connecting succeeded, with the protocol, or failed */
  connected: Promise<Protocol | undefined>;
  done: Promise<RelayResult>;
};

const count = (statics: RelayStatics, name: keyof RelayStatics) =>
  new TransformStream<ArrayBuffer, ArrayBuffer>({
    transform: (chunk, controller) => {
      statics[name] += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });

/** Relay between two WebSockets. Runs in a worker, or in the page. */
export const startRelay = (job: RelayJob, statics: RelayStatics): Relay => {
  const client = openSocketStream(job.dataUrl);
  let server: ServerLink | undefined;

  const connect = async () => {
    server = openServerLink(job.connStr, job.protocol);
    return Promise.all([client.opened, server.opened]);
  };
  const streams = connect();

  const run = async (): Promise<RelayResult> => {
    try {
      const [local, remote] = await streams;
      // Closing one direction closes the socket it writes to, which ends the
      // other. Don't cancel the source: that drops what is still being sent.
      const options = { preventCancel: true };
      await Promise.allSettled([
        local.readable
          .pipeThrough(count(statics, "recv"))
          .pipeTo(remote.writable, options),
        remote.readable
          .pipeThrough(count(statics, "send"))
          .pipeTo(local.writable, options),
      ]);
    } catch {
      // the client finds out below
    }
    // (closing it below changes how it ended)
    const end = server && { ...server.end };
    server?.close();
    // The client learns that the connection ended by this socket closing, so
    // let it open first if the tunnel server failed sooner.
    try {
      await client.opened;
      client.close();
      return { retry: false, end };
    } catch {
      return { retry: true };
    }
  };

  return {
    connected: streams.then(
      () => server?.protocol,
      () => undefined
    ),
    done: run(),
  };
};
