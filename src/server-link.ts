import { LinkEnd } from "./link-end";
import { openHttpStream } from "./http-stream";
import { pickFirst, Protocol, ProtocolOption } from "./protocol";
import { openSocketStream, SocketStream } from "./socket-stream";

export type ServerLink = SocketStream & {
  /** What it was opened with, once it is open */
  readonly protocol: Protocol;
};

/** Connect the tunnel server from the browser, in the way that works. */
export const openServerLink = (
  url: string,
  option: ProtocolOption
): ServerLink => {
  if (option === "http") return { ...openHttpStream(url), protocol: option };
  const socket = openSocketStream(url);
  if (option === "websocket") return { ...socket, protocol: option };

  let http: SocketStream | undefined;
  const openHttp = () => (http = openHttpStream(url));
  const getUsed = () => (http?.end.opened ? http : socket);
  return {
    opened: pickFirst(socket, openHttp),
    get protocol(): Protocol {
      return http && getUsed() === http ? "http" : "websocket";
    },
    get end(): LinkEnd {
      const { end } = getUsed();
      // browsers don't tell more than that about either
      return end.opened || !http ? end : { ...end, error: http.end.error };
    },
    close: () => {
      socket.close();
      http?.close();
    },
  };
};
