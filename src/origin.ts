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

/** The origin of a page from its address, or null if it isn't one. */
export const parseOrigin = (address: string): string | null => {
  const url = parseUrl(address);
  const isPage =
    url && /^https?:$/.test(url.protocol) && url.href === `${url.origin}/`;
  return isPage ? url.origin : null;
};

/**
 * Tells if a WebSocket comes from a page that this server served itself.
 * Browsers let any website connect to local ports, but always tell which one it
 * is. Programs other than browsers don't, and need no protection from websites.
 *
 * Another website can have its own name resolve to this machine, and then looks
 * like a page from here. So the name has to be one that belongs to it, or the
 * page has the public origin that a proxy in front gives it.
 */
export const isOwnPage = (
  req: IncomingMessage,
  ownName = "",
  publicOrigin = ""
): boolean => {
  const { origin } = req.headers;
  return (
    origin === undefined ||
    isSameOrigin(origin, publicOrigin) ||
    isOwnOrigin(req, origin, ownName)
  );
};

/** The same for a plain request, where browsers tell the origin only at times. */
export const isOwnAddress = (
  req: IncomingMessage,
  ownName = "",
  publicOrigin = ""
): boolean => {
  const { origin, host } = req.headers;
  // the proxy decides about the protocol, and doesn't have to tell
  const scheme = parseUrl(publicOrigin)?.protocol;
  return (
    isSameOrigin(origin ?? `${scheme}//${host}`, publicOrigin) ||
    isOwnOrigin(req, origin ?? `http://${host}`, ownName)
  );
};

const isSameOrigin = (origin: string, publicOrigin: string): boolean => {
  const expected = parseOrigin(publicOrigin);
  return expected !== null && parseOrigin(origin) === expected;
};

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
