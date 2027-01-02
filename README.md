<div align="center">
  <a href="https://github.com/jeffreytse/cactus-tunnel">
    <img alt="cactus-tunnel logo" src="public/img/cactus-tunnel.svg" width="260">
  </a>
  <p> 🌵 A charming TCP tunnel over WebSocket and Browser.  </p>

  <br> <h1>🌵 Cactus Tunnel 🌵</h1>

</div>

<h4 align="center">
  Reach the outside world from extremely restricted environments.
</h4>

<p align="center">

  <a href="https://github.com/sponsors/jeffreytse">
    <img src="https://img.shields.io/static/v1?label=sponsor&message=%E2%9D%A4&logo=GitHub&link=&color=greygreen"
      alt="Donate (GitHub Sponsor)" />
  </a>

  <a href="https://www.npmjs.com/package/cactus-tunnel">
    <img src="https://img.shields.io/npm/v/cactus-tunnel?color=brightgreen&logo=npm"
      alt="NPM Version" />
  </a>

  <a href="https://github.com/jeffreytse/cactus-tunnel/actions/workflows/tests.yml?query=branch%3Adevelop">
    <img src="https://img.shields.io/github/actions/workflow/status/jeffreytse/cactus-tunnel/tests.yml?branch=develop&label=tests"
      alt="Tests" />
  </a>

  <a href="https://github.com/jeffreytse/cactus-tunnel/actions/workflows/tests.yml?query=branch%3Adevelop">
    <img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fjeffreytse%2Fcactus-tunnel%2Fbadges%2Fcoverage.json"
      alt="Coverage" />
  </a>

  <a href="#-requirements">
    <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-brightgreen?logo=node.js&logoColor=white"
      alt="Node.js 22 or later" />
  </a>

  <a href="https://opensource.org/licenses/MIT">
    <img src="https://img.shields.io/badge/License-MIT-brightgreen.svg"
      alt="License: MIT" />
  </a>

  <a href="#-why-cactus-tunnel">
    <img src="https://img.shields.io/badge/made%20for-geeks-brightgreen"
      alt="Made for Geeks" />
  </a>

  <a href="https://liberapay.com/jeffreytse">
    <img src="https://img.shields.io/liberapay/goal/jeffreytse.svg?logo=liberapay"
      alt="Donate (Liberapay)" />
  </a>

  <a href="https://patreon.com/jeffreytse">
    <img src="https://img.shields.io/badge/support-patreon-F96854.svg?style=flat-square"
      alt="Donate (Patreon)" />
  </a>

  <a href="https://ko-fi.com/jeffreytse">
    <img height="20" src="https://ko-fi.com/img/githubbutton_sm.svg"
      alt="Donate (Ko-fi)" />
  </a>

</p>

<div align="center">
  <h4>
    <a href="#-why-cactus-tunnel">Why</a> |
    <a href="#-features">Features</a> |
    <a href="#%EF%B8%8F-installation">Install</a> |
    <a href="#-usage">Usage</a> |
    <a href="docs/manual.md">Manual</a> |
    <a href="https://cactus-tunnel.jeffreytse.net">Website</a> |
    <a href="#-credits">Credits</a> |
    <a href="#-license">License</a>
  </h4>
</div>

<div align="center">
  <sub>Built with ❤︎ by
  <a href="https://jeffreytse.net">jeffreytse</a> and
  <a href="https://github.com/jeffreytse/cactus-tunnel/graphs/contributors">contributors</a>
  </sub>
</div>
<br>

<img alt="Bridge Mode Web UI" src="docs/bridge-mode-webui.png" width="100%" />

## 🤔 Why Cactus Tunnel?

Maybe you have been in an extremely restricted environment, where the
terminal can't reach the outside world, SSH is blocked, and the browser is
the only thing that still works.

_Cactus Tunnel_ turns that browser into your way out. It opens a TCP tunnel to
another side of the world through a web page, just like a cactus under the
scorching sun absorbing nutrients in the endless desert.

> If you are a thirsty geek focused on finding new hydration, don't miss it.

Like this charming tool? Give it a star or sponsor me! I will respect your
crucial support and say THANK YOU!

## ✨ Features

- 🌐 Tunnel any TCP service (SSH, HTTP, databases, etc.) over WebSocket.
- 🌉 Bridge mode, which relays the traffic through your browser.
- 🚀 Direct mode, when the client can reach the tunnel server by itself.
- 📊 Live dashboard with status, uptime, transferred bytes and speed chart.
- 🌗 Dark, light and system themes for the dashboard.
- 🧩 Changes to plain HTTP requests by itself where WebSockets are blocked.
- 🩺 The bridge page checks what your network lets through, if a connection fails.
- 🔁 The bridge page reconnects to the client automatically.
- 🔑 Optional shared secret, so that only your clients can use the server.
- 🧦 Works with SSH as a SOCKS5 proxy.
- ⚙️  Configurable with command line options or environment variables.
- 📦 Usable as a command line tool or as a Node.js package.

## 🧭 How It Works

<p align="center">
  <img src="docs/how-it-works.svg" alt="Your app connects to the client. In bridge mode the client reaches the server under the firewall, through your browser. In direct mode it goes straight through, if that is allowed. The server connects to the target." width="100%"/>
</p>

It works in both directions, as the browser only makes outgoing connections:

| Goal | Inside the restricted network | Outside |
| --- | --- | --- |
| Reach external resources from inside | client and **browser** | tunnel server |
| [Reach internal resources from outside](docs/how-to/internal-resources.md) | **browser** and tunnel server | client |

There are two modes. The only difference is who connects to the tunnel server:

| Mode | Path of your data |
| --- | --- |
| Direct | local app → client → tunnel server → target |
| Bridge (`-b`) | local app → client → **browser** → tunnel server → target |

## 💼 Requirements

Node.js: >= 22

Bridge mode also needs a browser with WebSocket support.

## 🛠️ Installation

#### Using [npm](https://www.npmjs.com/package/cactus-tunnel)

```shell
npm install -g cactus-tunnel
```

#### Without installing

```shell
npx cactus-tunnel help
```

## 📚 Usage

These steps reach an external target from inside a restricted network. For the
other direction, see
[how to reach internal resources](docs/how-to/internal-resources.md).

**1.** Start the tunnel server on a machine that can reach your target:

```shell
cactus-tunnel server
```

**2.** Start the tunnel client on your machine, in bridge mode:

```shell
cactus-tunnel client -b ws://<your-tunnel-server>:7800 <your-target>:<port>
```

The bridge page opens in your browser. Keep it open, as it relays the traffic.
Update the server along with the client: with one of version 0.4.0 or older, at
most 120 connections work at once, and opening them takes longer.

**3.** Connect to `localhost:7700` as if it was your target.

Leave out `-b` to use direct mode. Use `cactus-tunnel help [command]` to show
the help, and see the [manual](docs/manual.md) for the full reference.

> [!WARNING]
> Without a [shared secret](#shared-secret), anyone who can reach the tunnel
> server can open connections to any target through it.
>
> The bridge page is only served to your own machine. To open it from another
> device, add `--bridge-hostname 0.0.0.0`, and restrict who can reach its port,
> for example with a firewall: whoever does can act as the bridge. Open it by IP
> address or the name of the machine then, as it can't connect under other names.

### Shared secret

Set the same secret for the server and the client, and the server refuses
everyone who doesn't know it:

```shell
openssl rand -hex 32                    # create one
export CT_SECRET=<your-secret>          # on both machines
```

There is also a `--secret` option, but other users of the machine may see it in
the list of processes. If only one side has a secret, nothing connects. Use `-v`
to see why a connection was refused.

The client proves that it knows the secret without sending it, so neither the
network nor the bridge page gets to see it. Use a long random one, as a short
one can be guessed from a recorded connection.

The secret does not encrypt your data, and doesn't stop someone who can change
the traffic from taking over a connection. For that, put the server behind a
reverse proxy with TLS and use a `wss://` URL, or tunnel something that is
encrypted already, such as SSH.

### Tunnel server

```shell
cactus-tunnel server [options]
```

| Option | Default | Description |
| --- | --- | --- |
| `-p, --port <port>` | `7800` | Listening port |
| `-h, --hostname <address>` | `0.0.0.0` | Listening hostname |
| `-s, --secret <secret>` | none | Only serve clients with this secret |
| `-v, --verbose` | off | Enable verbose output |

### Tunnel client

```shell
cactus-tunnel client [options] <server> <target>
```

- `<server>` : Tunnel server URL, e.g. `ws://your-tunnel-server:7800`, or several
  separated by commas, to use the first one that works
- `<target>` : Tunnel target, e.g. `your-linux-ssh-server:22`

| Option | Default | Description |
| --- | --- | --- |
| `-p, --port <port>` | `7700` | Listening port |
| `-h, --hostname <address>` | `127.0.0.1` | Listening hostname |
| `-b, --bridge-mode` | off | Relay the traffic through the browser |
| `-nb, --no-browser` | off | Don't open the browser automatically |
| `-bp, --bridge-port <port>` | `7900` | Bridge page listening port |
| `-bh, --bridge-hostname <address>` | `127.0.0.1` | Bridge page listening hostname |
| `--bridge-origin <url>` | none | Where a proxy serves the bridge page, e.g. `https://tunnel.example.com` |
| `-s, --secret <secret>` | none | Secret of the tunnel server |
| `--protocol <name>` | `auto` | `websocket`, `http`, or what works |
| `--proxy <url>` | from the environment | HTTP proxy for direct mode |
| `-v, --verbose` | off | Enable verbose output |

### Environment variables

They change the defaults above, and the command line options override them:

| Component | Port | Hostname |
| --- | --- | --- |
| Client | `CT_CLIENT_PORT` | `CT_CLIENT_HOSTNAME` |
| Server | `CT_SERVER_PORT` | `CT_SERVER_HOSTNAME` |
| Bridge | `CT_BRIDGE_PORT` | `CT_BRIDGE_HOSTNAME` |

`CT_SECRET` sets the secret of both the client and the server, and `CT_PROTOCOL`
the protocol of the client.

Direct mode uses the proxy in `HTTPS_PROXY` for a `wss://` server and the one in
`HTTP_PROXY` for `ws://`, except for the hosts in `NO_PROXY`. In bridge mode, the
browser uses its own proxy settings.

## 💡 Examples

### SSH SOCKS5 proxy

Start a tunnel client to your SSH server:

```shell
cactus-tunnel client -b ws://<your-tunnel-server>:7800 <your-ssh-server>:22
```

Open an SSH SOCKS5 proxy through the tunnel:

```shell
ssh -p 7700 -D 3128 -C -N <your-username>@localhost
```

- `-D 3128` : Open a SOCKS5 proxy on local port `3128`
- `-C`      : Compress the data to save bandwidth
- `-N`      : Don't execute remote commands, just forward ports

Then configure your system or browser to use `localhost:3128` as a SOCKS5 proxy.

### Request an external API

Start a tunnel client to the [IP API lookup service](https://ip-api.com/):

```shell
cactus-tunnel client -b ws://<your-tunnel-server>:7800 ip-api.com:80
```

Then request it through the tunnel:

```shell
$ curl http://localhost:7700/json/8.8.8.8 | jq
{
  "status": "success",
  "country": "United States",
  "countryCode": "US",
  "region": "VA",
  "regionName": "Virginia",
  "city": "Ashburn",
  "zip": "20149",
  "lat": 39.03,
  "lon": -77.5,
  "timezone": "America/New_York",
  "isp": "Google LLC",
  "org": "Google Public DNS",
  "as": "AS15169 Google LLC",
  "query": "8.8.8.8"
}
```

### Use as a package

```js
const { default: cactusTunnel } = require("cactus-tunnel");

const server = new cactusTunnel.Server({
  listen: { port: 7800, hostname: "0.0.0.0" },
  secret: process.env.CT_SECRET, // leave out to serve everyone
  logger: { silent: false },
  callback: () => console.info("server is ready"),
});

const client = new cactusTunnel.Client({
  listen: { port: 7700, hostname: "127.0.0.1" },
  server: "ws://127.0.0.1:7800",
  target: "your-linux-ssh-server:22",
  secret: process.env.CT_SECRET,
  // bridge: { port: 7900, hostname: "127.0.0.1" }, // enable bridge mode
  callback: () => console.info("client is ready"),
});
```

Call `client.close()` and `server.close()` to stop them.

## 💎 Credits

- [express](https://github.com/expressjs/express) - Fast, unopinionated, minimalist web framework for node.
- [ws](https://github.com/websockets/ws) - A fast WebSocket client and server.
- [winston](https://github.com/winstonjs/winston) - A logger for just about everything.

## 🔫 Contributing

Issues and Pull Requests are greatly appreciated. If you've never contributed to an open source project before I'm more than happy to walk you through how to create a pull request.

You can start by [opening an issue](https://github.com/jeffreytse/cactus-tunnel/issues/new) describing the problem that you're looking to resolve and we'll go from there.

See [CONTRIBUTING.md](CONTRIBUTING.md) for branches, pull requests and releases.
Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). Report
security problems [in private](SECURITY.md), not as an issue.

The source files are under `src/`, `bin/`, `public/` and `tests/`. Install the
dependencies, then run your changes from the built output:

```shell
npm install
npm run build
npm run start:cli help
```

Please run the tests before sending a change:

```shell
npm test               # everything
npm run test:unit      # everything except tests/e2e
npm run test:e2e       # real CLI processes and a real browser
npm run test:coverage  # everything, with a report in coverage/
npm run lint
```

Tests marked `test.failing` document known bugs. Once a bug is fixed its test
starts to fail: change it to a regular `test`.

## 🌈 License

This project is licensed under the [MIT license](https://opensource.org/licenses/mit-license.php) © Jeffrey Tse.
