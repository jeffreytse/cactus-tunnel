---
title: Getting started
description: Set up a TCP tunnel through your browser step by step, and open an SSH connection from a network that blocks it.
---

# Getting started

In this guide you open an SSH connection through your browser. You need:

- your own machine, with a browser and Node.js 22 or later
- a machine outside the network with Node.js 22 or later, for the tunnel server
- a target that the server can reach, here an SSH server

Check that you are allowed to tunnel out of a network before you do.

## 1. Install it

On both machines:

```shell
npm install -g cactus-tunnel
```

### Try the next version

To use what is coming before its release, install the preview instead, on both
machines:

```shell
npm install -g https://github.com/jeffreytse/cactus-tunnel/releases/download/preview/cactus-tunnel.tgz
```

It is rebuilt after every change that passes the tests, so it can still have
rough edges. Run the same command again to update it. To go back to the released
version:

```shell
npm install -g cactus-tunnel@latest
```

## 2. Start the server

On the machine outside, create a secret and start the server with it:

```shell
openssl rand -hex 32            # prints a secret
export CT_SECRET=<your-secret>
cactus-tunnel server
```

It listens on port 7800. Your browser has to reach that port, so open it in
the firewall of the server, or choose another one with `--port`.

<Unreleased since="0.5.0">

The secret. Version 0.4.0 ignores it and serves everyone, so restrict who can
reach its port, for example with a firewall.

</Unreleased>

::: warning Don't skip the secret
Without one, anyone who can reach the server can connect to any target through
it. See [Protect the server](/how-to/security).
:::

## 3. Start the client

On your own machine, with the same secret:

```shell
export CT_SECRET=<your-secret>
cactus-tunnel client -b ws://<server>:7800 <ssh-server>:22
```

The bridge page opens in your browser. Keep it open, as it relays the traffic.
It shows the status, the bytes sent and received, and the speed:

![The bridge page with its status, transferred bytes and speed chart](../bridge-mode-webui.png)

## 4. Connect

Use port 7700 on your own machine as if it was the target:

```shell
ssh -p 7700 <user>@localhost
```

That's it: you are connected through your browser.

## Next steps

- [Browse through a SOCKS5 proxy](/how-to/ssh#browse-through-a-socks5-proxy)
- [Reach databases and APIs](/how-to/databases-and-apis)
- [See every option](/manual)
