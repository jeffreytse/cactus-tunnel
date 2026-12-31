import { IncomingMessage } from "http";
import { isIP } from "net";
import { hostname } from "os";

const parseUrl = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/**
 * Tells if a WebSocket comes from a page that this server served itself.
 * Browsers let any website connect to local ports, but always tell which one it
 * is. Programs other than browsers don't, and need no protection from websites.
 *
 * Another website can have its own name resolve to this machine, and then looks
 * like a page from here. So the name has to be one that belongs to it.
 */
export const isOwnPage = (req: IncomingMessage, ownName = ""): boolean => {
  const { origin } = req.headers;
  return origin === undefined || isOwnOrigin(req, origin, ownName);
};

/** The same for a plain request, where browsers tell the origin only at times. */
export const isOwnAddress = (req: IncomingMessage, ownName = ""): boolean =>
  isOwnOrigin(req, req.headers.origin ?? `http://${req.headers.host}`, ownName);

const isOwnOrigin = (
  req: IncomingMessage,
  origin: string,
  ownName: string
): boolean => {
  const { host = "" } = req.headers;
  const url = parseUrl(origin);
  if (!url || url.host !== parseUrl(`http://${host}`)?.host) return false;

  const name = url.hostname;
  const machine = hostname().toLowerCase();
  return (
    isIP(name.replace(/^\[|\]$/g, "")) !== 0 ||
    ["localhost", ownName.toLowerCase(), machine, `${machine}.local`].includes(
      name
    )
  );
};
