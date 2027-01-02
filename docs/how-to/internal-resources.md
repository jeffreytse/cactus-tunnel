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

You need:

- a machine inside with a browser and Node.js 22 or later, that can reach the
  target
- a machine outside with Node.js 22 or later, whose port 7900 the browser can
  reach

## 1. Start the server inside

On the same machine as the browser, so that it only has to listen there:

```shell
openssl rand -hex 32            # prints a secret
export CT_SECRET=<your-secret>
cactus-tunnel server -h 127.0.0.1
```

## 2. Start the client outside

With the same secret:

```shell
export CT_SECRET=<your-secret>
cactus-tunnel client -b -nb -bh 0.0.0.0 ws://localhost:7800 <internal-target>:22
```

`localhost` is right here: the browser connects to that address, so it means the
machine inside. The server looks up the target, so use the name or address that
works inside.

::: warning Restrict who can reach port 7900
Whoever reaches it can act as the bridge. Let only the address of the restricted
network through, for example with a firewall. See
[Guard the bridge port](/how-to/security#guard-the-bridge-port).
:::

## 3. Open the bridge page inside

Open `http://<ip-of-the-client>:7900` in the browser inside, and keep it open. Use
the IP address, as the page can't connect under most names.

### Let Chrome connect to the server

Chrome protects `localhost` and the local network from websites. It refuses the
connection to the server if the client has a public IP address. The client then
says that it can't reach the tunnel server. In our tests with Chrome 159, a client
with a private address such as `192.168.0.10` needed none of this.

To allow it, in the browser inside:

1. Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
2. Add `http://<ip-of-the-client>:7900`, enable the setting, and restart Chrome.
3. Open the bridge page again, and allow access to the local network when Chrome
   asks, or in the settings of the site.

Only add the address of your own client, and remove it when you are done. A
managed browser may not let you change this.

Serving the page over HTTPS doesn't help yet, as it then can't connect to the
client.

## 4. Connect from outside

On the machine of the client, use port 7700 as if it was the target:

```shell
ssh -p 7700 <user>@localhost
```

To let other machines use that port, add `-h 0.0.0.0` to the client. The secret
doesn't protect it: whoever reaches the port gets to the target. So restrict it
with a firewall too.

## Is it encrypted?

Not between the client and the browser, as the bridge page uses plain HTTP. SSH
encrypts its own traffic. Don't send anything unencrypted this way.
