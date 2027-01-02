---
title: Node.js package
description: Start the Cactus Tunnel client and server from your own Node.js program.
---

# Node.js package

```shell
npm install cactus-tunnel
```

```js
const { default: cactusTunnel } = require("cactus-tunnel");

const server = new cactusTunnel.Server({
  listen: { port: 7800, hostname: "0.0.0.0" },
  secret: process.env.CT_SECRET,
  callback: () => console.info("server is ready"),
});

const client = new cactusTunnel.Client({
  listen: { port: 7700, hostname: "127.0.0.1" },
  server: "ws://127.0.0.1:7800",
  target: "your-linux-ssh-server:22",
  secret: process.env.CT_SECRET,
  callback: () => console.info("client is ready"),
});
```

Call `client.close()` and `server.close()` to stop them.

## Options

<Unreleased since="0.5.0">

`secret`, `protocol`, `proxy`, `onProtocol`, and several addresses in `server`.
Version 0.4.0 doesn't know them.

</Unreleased>

| Option | Used by | Description |
| --- | --- | --- |
| `listen` | both | `port` and `hostname` to listen on |
| `server` | client | URL of the tunnel server, or several separated by commas |
| `target` | client | Host and port to connect to |
| `bridge` | client | `port` and `hostname` of the bridge page. Enables bridge mode. Without a `hostname`, only your own machine gets the page. `origin` is where a reverse proxy serves it, such as `https://tunnel.example.com` |
| `secret` | both | [Shared secret](/how-to/security). Leave it out to serve everyone |
| `protocol` | client | `auto`, `websocket` or `http`. By default, it takes [what works](/manual#protocol) |
| `proxy` | client | URL of an HTTP proxy for direct mode, or a function that returns it for a server. The environment isn't used |
| `logger` | both | `{ silent: false }` prints what happens |
| `onProblem` | client | Gets a message that tells why connections fail |
| `onProtocol` | client | Gets `websocket` or `http`, and the server, once connected and when that changes |
| `callback` | both | Runs once it listens |

In bridge mode, `client.getBridgeUrl()` returns the address of the page, and
`client.autoOpenBridge()` opens it in the browser.
