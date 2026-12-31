export const sleep = (t: number) => new Promise((s) => setTimeout(s, t));

export const assignDeep = (target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> => {
  target = JSON.parse(JSON.stringify(target)) as Record<string, unknown>;
  for (const [key, value] of Object.entries(source)) {
    if (typeof target[key] === "object" && target[key] !== null && typeof value === "object" && value !== null) {
      target[key] = assignDeep(target[key] as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      target[key] = value;
    }
  }
  return target;
};

export const fixAddress = (address: string) => {
  // windows doesn't support to connect to address 0.0.0.0:<port>
  return address.replace("0.0.0.0", "127.0.0.1");
}

/** Several servers are separated by commas. */
export const parseServers = (servers: string) =>
  servers
    .split(",")
    .map((server) => server.trim())
    .filter(Boolean);

export const formTunnelUrl = (server: string) => {
  // both work, but only the first one in older browsers
  server = fixAddress(server).replace(/^http/, "ws");
  server += server.slice(-1) === "/" ? "" : "/";
  return `${server}tunnel`;
};

export const formConnStr = (server: string, target: string) => {
  const encodedTarget = encodeURIComponent(fixAddress(target));
  return `${formTunnelUrl(server)}?target=${encodedTarget}`;
};

// Servers that can't multiplex miss the target, and close the connection
export const formMuxConnStr = (server: string) =>
  `${formTunnelUrl(server)}?mux=1`;

/** What a client with a secret requests in place of a target to multiplex */
export const MUX_REQUEST = "mux";

// Not a target or mux parameter: a server that knows no secrets has to refuse
export const formAuthConnStr = (server: string, request: string) =>
  `${formTunnelUrl(server)}?auth=${encodeURIComponent(request)}`;

export const parseAuthRequest = (value: string) =>
  new URL(value, "http://localhost").searchParams.get("auth");

export const isMuxConnStr = (value: string) =>
  new URL(value, "http://localhost").searchParams.has("mux");

export const parseConnStr = (value: string) => {
  const result = new URL(value || "", "http://localhost");
  return parseTarget(result.searchParams.get("target") || "");
};

export const parseTarget = (target: string) => {
  const [hostname, port] = target.split(":");

  const portNum = parseInt(port);
  if (isNaN(portNum) || portNum <= 0 || portNum > 65535 || hostname.length === 0) {
    return;
  }

  return { hostname, port: portNum };
};

export const humanizeBytes = (bytes: number, decimals?: number) => {
  if (bytes == 0) return "0 Bytes";
  const k = 1024,
    dm = decimals || 2,
    sizes = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"],
    i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
};
