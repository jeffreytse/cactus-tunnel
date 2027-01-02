#!/usr/bin/env node

import commander from "commander";
import cactusTunnel from "../src/";
import config from "../src/config";
import { parseOrigin } from "../src/origin";
import { findProxy, nameProxy, parseProxy } from "../src/proxy";
import { checkProtocol, ProtocolOption, PROTOCOLS } from "../src/protocol";
import pkg from "../package.json";
import { parseServers } from "../src/utils";

const program = new commander.Command();

program.name(pkg.name).description(pkg.description).version(pkg.version);

const myParseInt = (value: string) => {
  // parseInt takes a string and a radix
  const parsedValue = parseInt(value, 10);
  if (isNaN(parsedValue)) {
    throw new commander.InvalidArgumentError("Not a number.");
  }
  return parsedValue;
};

const parseSecret = (value: string) => {
  if (value === "") {
    throw new commander.InvalidArgumentError("It must not be empty.");
  }
  return value;
};

const checkProxy = (value: string) => {
  try {
    parseProxy(value);
  } catch (err) {
    throw new commander.InvalidArgumentError((err as Error).message);
  }
  return value;
};

const checkOrigin = (value: string) => {
  const origin = parseOrigin(value);
  if (!origin) {
    throw new commander.InvalidArgumentError(
      "It must be like https://tunnel.example.com, without a path."
    );
  }
  return origin;
};

/** Direct mode uses the proxy of the option, or else of the environment. */
const getProxy = (servers: string[], options: commander.OptionValues) => {
  if (options.bridgeMode) {
    if (options.proxy === undefined) return;
    return program.error(
      "error: --proxy is for direct mode. In bridge mode, the browser uses its own proxy settings."
    );
  }
  // the environment can set one for each server
  const find = (server: string): string | undefined =>
    options.proxy ?? findProxy(server);
  try {
    const proxies = servers.map(find).filter(Boolean) as string[];
    new Set(proxies.map(nameProxy)).forEach((name) =>
      console.info(`using the proxy: ${name}`)
    );
  } catch (err) {
    program.error(
      `error: can't use the proxy of the environment. ${(err as Error).message}`
    );
  }
  return find;
};

program.usage("help [command]");

program
  .command("client")
  .description(`runs ${pkg.name} in client mode`)
  .argument(
    "<server>",
    "tunnel server url, or several to try separated by commas, e.g. ws://your-tunnel-server:7800"
  )
  .argument("<target>", "tunnel target url, e.g. your-linux-ssh-server:22")
  .option(
    "-p, --port <port>",
    "tunnel client listening port",
    myParseInt,
    config.client.port
  )
  .option(
    "-h, --hostname <address>",
    "tunnel client listening hostname",
    config.client.hostname
  )
  .option("-b, --bridge-mode", "enable tunnel bridge mode")
  .option("-nb, --no-browser", "disable auto open browser when in bridge mode")
  .option(
    "-bp, --bridge-port <port>",
    "tunnel bridge listening port",
    myParseInt,
    config.bridge.port
  )
  .option(
    "-bh, --bridge-hostname <address>",
    "tunnel bridge listening hostname",
    config.bridge.hostname
  )
  // the help shows default values, but not the one from the environment
  .option(
    "--bridge-origin <url>",
    "where a proxy serves the bridge page, e.g. https://tunnel.example.com",
    checkOrigin
  )
  // the help shows default values, so don't pass the one from the environment
  .option(
    "-s, --secret <secret>",
    "secret of the tunnel server, better set as CT_SECRET",
    parseSecret
  )
  // the help shows default values, but not the one from the environment
  .addOption(
    new commander.Option(
      "--protocol <name>",
      "how to connect the server, auto takes what works"
    )
      .choices(PROTOCOLS)
      .default(undefined, "auto")
  )
  .option(
    "--proxy <url>",
    "http proxy for direct mode, better set as HTTPS_PROXY if it has a password",
    checkProxy
  )
  .option("-v, --verbose", "enable verbose output")
  .action((server, target, options) => {
    const servers = parseServers(server);
    if (servers.length === 0) {
      program.error("error: the url of the tunnel server is missing.");
    }
    const proxy = getProxy(servers, options);
    const protocol: ProtocolOption = options.protocol ?? config.protocol;
    try {
      checkProtocol(protocol);
    } catch (err) {
      program.error(`error: CT_PROTOCOL is wrong. ${(err as Error).message}`);
    }
    let bridgeOrigin: string | undefined = options.bridgeOrigin;
    if (options.bridgeMode && !bridgeOrigin && config.bridge.origin) {
      try {
        bridgeOrigin = checkOrigin(config.bridge.origin);
      } catch (err) {
        program.error(
          `error: CT_BRIDGE_ORIGIN is wrong. ${(err as Error).message}`
        );
      }
    }
    const client = new cactusTunnel.Client({
      listen: {
        port: options.port,
        hostname: options.hostname,
      },
      bridge: options.bridgeMode
        ? {
            port: options.bridgePort,
            hostname: options.bridgeHostname,
            origin: bridgeOrigin,
          }
        : undefined,
      server,
      target,
      proxy,
      protocol,
      secret: options.secret ?? config.secret,
      logger: {
        silent: options.verbose ? false : true,
      },
      // (the verbose output has them already)
      onProtocol: options.verbose
        ? undefined
        : (name, url) =>
            console.info(
              servers.length > 1
                ? `connected to ${url} with: ${name}`
                : `connected with: ${name}`
            ),
      onProblem: options.verbose
        ? undefined
        : (message) => console.error(`${pkg.name}: ${message}`),
    });
    console.info(
      `client listening at: tcp://${options.hostname}:${options.port}`
    );
    if (options.bridgeMode) {
      const url = `http://${options.bridgeHostname}:${options.bridgePort}`;
      console.info(`bridge listening on: ${url}`);
      if (bridgeOrigin) console.info(`bridge page served at: ${bridgeOrigin}`);
      if (options.browser) {
        client.autoOpenBridge(url);
      }
    }
  });

program
  .command("server")
  .description(`runs ${pkg.name} in server mode`)
  .option(
    "-p, --port <port>",
    "tunnel server listening port",
    myParseInt,
    config.server.port
  )
  .option(
    "-h, --hostname <address>",
    "tunnel server listening hostname",
    config.server.hostname
  )
  // the help shows default values, so don't pass the one from the environment
  .option(
    "-s, --secret <secret>",
    "only serve clients with this secret, better set as CT_SECRET",
    parseSecret
  )
  .option("-v, --verbose", "enable verbose output")
  .action((options) => {
    new cactusTunnel.Server({
      listen: {
        port: options.port,
        hostname: options.hostname,
      },
      secret: options.secret ?? config.secret,
      logger: {
        silent: options.verbose ? false : true,
      },
    });
    console.info(
      `server listening at: http://${options.hostname}:${options.port}`
    );
  });

program.parse();
