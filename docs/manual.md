---
title: Command line reference
description: Every command, option and environment variable of the cactus-tunnel client and server, with examples.
---

# Command line reference

## Usage

```
cactus-tunnel <command> [options]
```

## Commands

| Command | Description |
|---------|-------------|
| `client <server> <target>` | Run in client mode |
| `server` | Run in server mode |
| `help [command]` | Show help |

---

## `client`

<Unreleased since="0.5.0">

Several servers, the secret, the protocol and the proxy. Version 0.4.0 ignores their variables, and
doesn't know the options.

</Unreleased>

Run cactus-tunnel in client mode. Listens for local TCP connections and forwards them through the tunnel.

```
cactus-tunnel client [options] <server> <target>
```

### Arguments

| Argument | Description |
|----------|-------------|
| `server` | Tunnel server URL (e.g. `ws://host:7800`), or [several](#several-servers) separated by commas. |
| `target` | Target host and port to connect to (e.g. `ssh-server:22`). |

### Options

| Flag | Default | Env var | Description |
|------|---------|---------|-------------|
| `-p, --port <port>` | `7700` | `CT_CLIENT_PORT` | Local listening port |
| `-h, --hostname <address>` | `127.0.0.1` | `CT_CLIENT_HOSTNAME` | Local listening hostname |
| `-b, --bridge-mode` | `false` | — | Enable bridge mode (requires a browser to relay traffic) |
| `-nb, --no-browser` | — | — | Disable auto-opening the browser in bridge mode |
| `-bp, --bridge-port <port>` | `7900` | `CT_BRIDGE_PORT` | Bridge web server listening port |
| `-bh, --bridge-hostname <address>` | `127.0.0.1` | `CT_BRIDGE_HOSTNAME` | Bridge web server listening hostname |
| `--bridge-origin <url>` | — | `CT_BRIDGE_ORIGIN` | Where a reverse proxy serves the bridge page, such as `https://tunnel.example.com`. Newer than version 0.5.0 |
| `-s, --secret <secret>` | — | `CT_SECRET` | Secret of the tunnel server. Prefer the variable, as options show up in the list of processes |
| `--protocol <name>` | `auto` | `CT_PROTOCOL` | How to connect the server: `auto`, `websocket` or `http`, see [Protocol](#protocol) |
| `--proxy <url>` | — | `HTTPS_PROXY`, `HTTP_PROXY` | HTTP proxy for direct mode, see [Proxy](#proxy) |
| `-v, --verbose` | `false` | — | Enable verbose logging |
| `--help` | — | — | Show help |

### Modes

**Direct mode** — client connects directly to the tunnel server over WebSocket.

```
[local TCP app] → [cactus-tunnel client] → [WebSocket] → [cactus-tunnel server] → [target]
```

**Bridge mode** — client opens a web UI in the browser; the browser acts as the WebSocket relay.

```
[local TCP app] → [cactus-tunnel client] → [Browser WebSocket] → [cactus-tunnel server] → [target]
```

Use `-b` to enable it.

### Several servers

If a network blocks one address of your server, another one may still work. Give
all of them, separated by commas and without spaces:

```
cactus-tunnel client -b wss://tunnel.example.com,wss://backup.example.net ssh-server:22
```

The client tries them in this order, and starts with the next one if there is no
connection after 5 seconds. It stays with the one that worked for as long as that
does. All of them need the same secret, and have to reach the target.

### Protocol

You don't have to choose one. The client finds out what works, in both modes:

| Name | What it does |
|------|--------------|
| `auto` | Tries a WebSocket. If that fails, or takes longer than 3 seconds, it also tries plain HTTP and takes what connects first |
| `websocket` | Only uses WebSockets, which are the fastest |
| `http` | Only uses plain HTTP requests, which more networks let pass |

`auto` remembers that plain HTTP was needed, and checks after 5 minutes if
WebSockets work by now. It is the address of the server that decides about
encryption: `wss://` is encrypted with every protocol, and `ws://` with none.

Plain HTTP needs a server newer than version 0.4.0.

### Proxy

Direct mode can reach the tunnel server through an HTTP proxy, such as
`http://user:password@proxy.example.com:3128`. Encode special characters of the
password, like `%40` for `@`. In bridge mode, the browser uses its own proxy
settings.

| Variable | Description |
|----------|-------------|
| `HTTPS_PROXY` | Proxy for a `wss://` server |
| `HTTP_PROXY` | Proxy for a `ws://` server |
| `ALL_PROXY` | Proxy if the one above isn't set |
| `NO_PROXY` | Hosts to reach without a proxy, separated by commas. `example.com` includes its subdomains, and `*` is every host |

Names in small letters work too. `--proxy` overrides all of them. Without it, a
server on `localhost` is reached without a proxy. SOCKS proxies, and logins with
NTLM or Kerberos, aren't supported.

---

## `server`

Run cactus-tunnel in server mode. Accepts WebSocket connections from clients and proxies TCP traffic to targets.

```
cactus-tunnel server [options]
```

### Options

| Flag | Default | Env var | Description |
|------|---------|---------|-------------|
| `-p, --port <port>` | `7800` | `CT_SERVER_PORT` | Listening port |
| `-h, --hostname <address>` | `0.0.0.0` | `CT_SERVER_HOSTNAME` | Listening hostname |
| `-s, --secret <secret>` | — | `CT_SECRET` | Only serve clients with this secret. Prefer the variable, as options show up in the list of processes |
| `-v, --verbose` | `false` | — | Enable verbose logging |
| `--help` | — | — | Show help |

---

## Environment Variables

Environment variables set default values for the secret, the protocol and all port and hostname options. CLI flags override them.

| Variable | Default | Description |
|----------|---------|-------------|
| `CT_CLIENT_PORT` | `7700` | Client listening port |
| `CT_CLIENT_HOSTNAME` | `127.0.0.1` | Client listening hostname |
| `CT_SERVER_PORT` | `7800` | Server listening port |
| `CT_SERVER_HOSTNAME` | `0.0.0.0` | Server listening hostname |
| `CT_BRIDGE_PORT` | `7900` | Bridge web server port |
| `CT_BRIDGE_HOSTNAME` | `127.0.0.1` | Bridge web server hostname |
| `CT_BRIDGE_ORIGIN` | — | Where a reverse proxy serves the bridge page |
| `CT_SECRET` | — | Secret shared by the client and the server |
| `CT_PROTOCOL` | `auto` | How the client connects the server |

---

## Examples

### Start a server

```sh
cactus-tunnel server
```

Listens on `0.0.0.0:7800` by default.

```sh
cactus-tunnel server --port 9000 --hostname 0.0.0.0
```

### Direct mode — proxy a remote port locally

Forward `localhost:7700` → tunnel server → `target-host:22`:

```sh
cactus-tunnel client ws://tunnel-server:7800 target-host:22
```

Then connect via the local port:

```sh
ssh -p 7700 user@localhost
```

### Bridge mode — SSH SOCKS5 proxy through a browser

Start the client in bridge mode:

```sh
cactus-tunnel client ws://tunnel-server:7800 your-ssh-server:22 --bridge-mode
```

The browser opens automatically at `http://localhost:7900` and acts as the WebSocket relay.

Open an SSH SOCKS5 proxy through the tunnel:

```sh
ssh -p 7700 -D 3128 -C -N user@localhost
```

Configure your system or browser to use `localhost:3128` as a SOCKS5 proxy.

### Bridge mode — request an external HTTP API

```sh
cactus-tunnel client ws://tunnel-server:7800 ip-api.com:80 --bridge-mode
```

Then:

```sh
curl http://localhost:7700/json/8.8.8.8
```

### Suppress browser auto-open

```sh
cactus-tunnel client ws://tunnel-server:7800 target:22 --bridge-mode --no-browser
```

### Override defaults with environment variables

```sh
CT_CLIENT_PORT=8080 CT_SERVER_PORT=9000 cactus-tunnel client ws://server:9000 target:22
```
