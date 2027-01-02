---
title: Protect the server
description: Keep strangers out of your WebSocket tunnel with a shared secret, encrypt it with TLS, and guard the bridge port.
---

# Protect the server

<Unreleased since="0.5.0">

The shared secret, and the protection of the bridge from other websites. Version
0.4.0 ignores `CT_SECRET` and serves everyone, so restrict who can reach both
ports, for example with a firewall.

</Unreleased>

## Set a shared secret

Without one, anyone who can reach the tunnel server can connect to any target
through it. Set the same secret on both machines:

```shell
openssl rand -hex 32            # prints a secret
export CT_SECRET=<your-secret>
```

If only one side has a secret, nothing connects. There is also a `--secret`
option, but other users of the machine may see it in the list of processes.

The server sends a random challenge, and the client answers with a proof that it
knows the secret. So the secret itself never travels, a recorded answer is of no
use later, and the bridge page can't change the target. Use a long random secret,
as a short one can be guessed from a recorded connection.

## Encrypt the traffic

The secret doesn't encrypt anything, and doesn't stop someone who can change the
traffic from taking over a connection. SSH protects itself. For anything else,
put a reverse proxy with TLS in front of the server. With
[Caddy](https://caddyserver.com) the `Caddyfile` is:

```
tunnel.example.com {
	reverse_proxy 127.0.0.1:7800
}
```

Have the server listen only for the proxy, and use a `wss://` address:

```shell
cactus-tunnel server -h 127.0.0.1
```

```shell
cactus-tunnel client -b wss://tunnel.example.com <target>:22
```

## Guard the bridge port

In bridge mode the client serves its page on port 7900, only to your own machine.
Other websites that you visit can't take over the bridge.

<Unreleased since="0.5.0">

Version 0.4.0 serves the page to the whole network, unless you add
`-bh 127.0.0.1`.

</Unreleased>

To open the page from another device, let the client listen on all addresses:

```shell
cactus-tunnel client -b -bh 0.0.0.0 ws://<server>:7800 <target>:22
```

Whoever reaches the port can then act as the bridge, and read what isn't
encrypted. So restrict who can, for example with a firewall. Open the page by IP
address, the name of the machine, or the name given with `-bh`. It can't connect
under other names.

### Encrypt the bridge page

<Unreleased since="0.6.0">

`--bridge-origin`, and bridge pages over HTTPS. They don't connect in version
0.5.0.

</Unreleased>

If the page crosses a network that you don't trust, put a reverse proxy with TLS
in front of it. Let only the address that the browser comes from through:

```
tunnel.example.com {
	@denied not remote_ip <ip-of-the-browser>
	abort @denied
	reverse_proxy 127.0.0.1:7900
}
```

Tell the client where the page is, and leave out `-bh`, so that nobody gets around
the proxy:

```shell
cactus-tunnel client -b -nb --bridge-origin https://tunnel.example.com \
  ws://<server>:7800 <target>:22
```

The bridge only accepts pages with exactly this address, and those of your own
machine. Browsers block connections from an HTTPS page to a `ws://` server, so the
server needs a `wss://` address too, unless it is on `localhost`.
