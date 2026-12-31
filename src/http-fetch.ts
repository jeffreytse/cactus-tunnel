import http from "http";
import https from "https";
import { Readable } from "stream";
import { HttpFetch } from "./http-stream";
import { getProxyHeaders, parseProxy, useProxy } from "./proxy";

/**
 * The fetch of the client, which can use a proxy. An unencrypted request goes
 * to the proxy itself, as many proxies only connect to port 443.
 */
export const createFetch = (proxy?: string) => {
  const isDirect = proxy === undefined;
  const plain = { keepAlive: true };
  const tunnel = isDirect ? undefined : useProxy(proxy, plain);
  const agents = [new http.Agent(plain), new https.Agent(plain)];
  const getAgent = (url: URL) => agents[url.protocol === "https:" ? 1 : 0];

  const fetch: HttpFetch = (address, { method, body, signal }) =>
    new Promise((resolve, reject) => {
      const url = new URL(address);
      const isSecure = url.protocol === "https:";
      const headers = { "Content-Length": body.length };
      const start = () => {
        if (isDirect || isSecure) {
          const agent = tunnel?.agent || getAgent(url);
          return (isSecure ? https : http).request(url, {
            method,
            headers,
            agent,
            signal,
          });
        }
        const via = parseProxy(proxy);
        return (via.protocol === "https:" ? https : http).request({
          protocol: via.protocol,
          hostname: via.hostname.replace(/^\[|\]$/g, ""),
          port: via.port,
          path: address,
          method,
          headers: { ...headers, ...getProxyHeaders(via), Host: url.host },
          agent: getAgent(via),
          signal,
        });
      };
      start()
        .on("response", (res) =>
          resolve(
            new Response(Readable.toWeb(res) as unknown as ReadableStream, {
              status: res.statusCode,
              statusText: res.statusMessage,
            })
          )
        )
        .on("error", (err: NodeJS.ErrnoException) => {
          const message = err.message || err.code || "";
          reject(new Error(tunnel?.explain(message) ?? message));
        })
        .end(body);
    });

  const close = () => {
    [...agents, tunnel?.agent].forEach((agent) => agent?.destroy());
  };
  return { fetch, close };
};
