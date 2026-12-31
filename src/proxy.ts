import { AgentOptions } from "http";
import { HttpsProxyAgent } from "https-proxy-agent";

/** An address without a scheme is one of an HTTP proxy, as with other tools. */
export const parseProxy = (value: string): URL => {
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    // (it can have a password, so don't repeat it)
    throw new Error("The address of the proxy is not valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `A ${url.protocol}// proxy is not supported, only http:// and https://.`
    );
  }
  return url;
};

/** What to call a proxy in messages: leaves out the password. */
export const nameProxy = (value: string) => {
  const { protocol, host } = parseProxy(value);
  return `${protocol}//${host}`;
};

const isLoopback = (hostname: string) =>
  /^(localhost|.+\.localhost|127\.[\d.]+|\[::1\])$/.test(hostname);

/** Tells if NO_PROXY has the host: `*`, or names, also with a port. */
const isExcluded = (hostname: string, port: string, noProxy: string) =>
  noProxy
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((entry) => {
      if (entry === "*") return true;
      const [, name, onlyPort] = /^(\[.+\]|[^:]+):(\d+)$/.exec(entry) || [
        "",
        entry,
      ];
      if (onlyPort && onlyPort !== port) return false;
      const domain = name.replace(/^\*?\./, "");
      return (
        hostname === domain ||
        hostname === `[${domain}]` ||
        hostname.endsWith(`.${domain}`)
      );
    });

/** The proxy that the environment sets for a tunnel server, if any. */
export const findProxy = (
  server: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined => {
  let url: URL;
  try {
    url = new URL(server);
  } catch {
    return undefined;
  }
  const get = (name: string) => env[name] || env[name.toUpperCase()];
  const isSecure = url.protocol === "wss:" || url.protocol === "https:";
  const port = url.port || (isSecure ? "443" : "80");
  // a proxy has another localhost
  if (isLoopback(url.hostname)) return undefined;
  if (isExcluded(url.hostname, port, get("no_proxy") || "")) return undefined;
  return get(isSecure ? "https_proxy" : "http_proxy") || get("all_proxy");
};

/** For requests that the proxy handles itself. */
export const getProxyHeaders = ({ username, password }: URL) => {
  if (!username && !password) return {};
  const login = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  return {
    "Proxy-Authorization": `Basic ${Buffer.from(login).toString("base64")}`,
  };
};

/**
 * Open connections through a proxy. An error of the connection only tells
 * about the last step, so `explain` adds what the proxy had to do with it.
 */
export const useProxy = (value: string, options?: AgentOptions) => {
  const agent = new HttpsProxyAgent<string>(parseProxy(value), options);
  let refusal = "";
  agent.on(
    "proxyConnect",
    ({ statusCode, statusText }: { statusCode: number; statusText: string }) => {
      refusal = statusCode === 200 ? "" : `${statusCode} ${statusText}`.trim();
    }
  );
  const name = nameProxy(value);
  return {
    agent,
    /** Tells if the proxy would refuse any other request as well */
    isRefused: (isSecure: boolean) =>
      refusal !== "" && (isSecure || refusal.startsWith("407")),
    explain: (error: string) =>
      refusal
        ? `the proxy ${name} refused: ${refusal}`
        : `${error} (through the proxy ${name})`,
  };
};
