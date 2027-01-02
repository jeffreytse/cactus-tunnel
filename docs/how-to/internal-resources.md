---
title: Reach internal resources
description: Let someone outside reach a machine inside a restricted network, through a browser that only makes outgoing connections.
---

# Reach internal resources

Someone outside needs a machine inside a network that lets no connections in. A
browser inside can carry them: it connects out to the client, and to the tunnel
server next to it.

```
outside         |  inside
app → client  <-|--  browser → server → internal target
```

::: warning Ask first
This opens a way into the network. Get permission from whoever is responsible for
it, and close the bridge page when you no longer need it.
:::

<Unreleased since="0.6.0">

`--bridge-origin`, and bridge pages over HTTPS. They don't connect in version
0.5.0.

</Unreleased>

You need:

- a machine inside with a browser and Node.js 22 or later, that can reach the
  target
- a machine outside with Node.js 22 or later, and a domain name that points to it,
  here `tunnel.example.com`

## 1. Start the server inside

On the same machine as the browser, so that it only has to listen there:

```shell
openssl rand -hex 32            # prints a secret
export CT_SECRET=<your-secret>
cactus-tunnel server -h 127.0.0.1
```

## 2. Serve the bridge page outside

Chrome only lets a page from the internet connect to `localhost` if the page uses
HTTPS. So put a reverse proxy with TLS in front of the client. With
[Caddy](https://caddyserver.com) the `Caddyfile` is:

```
tunnel.example.com {
	@denied not remote_ip <public-ip-of-the-restricted-network>
	abort @denied
	reverse_proxy 127.0.0.1:7900
}
```

::: warning Don't leave out the address
Whoever can open the page can act as the bridge, and read what isn't encrypted.
:::

Then start the client, with the same secret:

```shell
export CT_SECRET=<your-secret>
cactus-tunnel client -b -nb --bridge-origin https://tunnel.example.com \
  ws://localhost:7800 <internal-target>:22
```

`localhost` is right here: the browser connects to that address, so it means the
machine inside. The server looks up the target, so use the name or address that
works inside.

## 3. Open the bridge page inside

Open `https://tunnel.example.com` in the browser inside, and keep it open. Allow
access to the local network when Chrome asks, or in the settings of the site. If
you don't, the client says that it can't reach the tunnel server. A managed
browser may not let you allow it.

## 4. Connect from outside

On the machine of the client, use port 7700 as if it was the target:

```shell
ssh -p 7700 <user>@localhost
```

To let other machines use that port, add `-h 0.0.0.0` to the client. The secret
doesn't protect it: whoever reaches the port gets to the target. So restrict it
with a firewall.

## Without a domain name

If the client has a private address that the browser can reach, such as
`192.168.0.10`, you don't need HTTPS. Let the client listen on all addresses, and
[restrict who can reach port 7900](/how-to/security#guard-the-bridge-port):

```shell
cactus-tunnel client -b -nb -bh 0.0.0.0 ws://localhost:7800 <internal-target>:22
```

Then open `http://<ip-of-the-client>:7900` inside. This worked in our tests with
Chrome 159, without a permission. The bridge page isn't encrypted then, so only
use it for what encrypts its own traffic, like SSH.
