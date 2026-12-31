---
title: Strict networks and company proxies
description: Get a TCP tunnel through a company proxy or a firewall that only allows web traffic, with an encrypted WebSocket on port 443.
---

# Strict networks and company proxies

Many strict networks allow only encrypted web traffic on port 443. The tunnel
gets through when the server looks like any other website there. Set it up like
this from the start if you don't know what your network blocks.

Check that you are allowed to tunnel out of a network before you do.

<Unreleased since="0.5.0">

The secret, plain HTTP, several servers, the proxy of direct mode, and what tells
you why a connection fails. Version 0.4.0 ignores `CT_SECRET` and serves everyone.

</Unreleased>

## 1. Put the server on port 443

You need a domain name that points to the machine outside, with ports 80 and
443 open. [Caddy](https://caddyserver.com) gets the certificate for it. Its
`Caddyfile` is:

```
tunnel.example.com {
	reverse_proxy 127.0.0.1:7800
}
```

Start the tunnel server so that only Caddy can reach it:

```shell
export CT_SECRET=<your-secret>
cactus-tunnel server -h 127.0.0.1
```

## 2. Connect with `wss://`

On your own machine, use bridge mode. The browser then takes care of the proxy
and its password.

```shell
export CT_SECRET=<your-secret>
cactus-tunnel client -b wss://tunnel.example.com <ssh-server>:22
```

Without a browser, direct mode works through an HTTP proxy with no password or a
simple one. It doesn't know the Windows logins NTLM and Kerberos, so use bridge
mode for those.

```shell
export CT_SECRET=<your-secret>
export HTTPS_PROXY=http://<user>:<password>@<proxy>:<port>
cactus-tunnel client wss://tunnel.example.com <ssh-server>:22
```

If the proxy decrypts the traffic, direct mode also has to trust its certificate:
set `NODE_EXTRA_CA_CERTS` to the file with it. See the
[command line reference](/manual#proxy) for the details.

## 3. If it still doesn't work

The bridge page shows why, and has the button **Check the connection**. For each
server it tells whether WebSockets and plain HTTP get through.

- **Something else answers.** Often that is the login page of a company proxy.
  The check has a link that opens the server in a tab. Log in there, and check
  again. If the page says that the address is blocked, use another one.
- **The address is blocked.** Many filters block domains that are new or that
  they don't know. Give the server a second name, and use
  [both](/manual#several-servers):

  ```shell
  cactus-tunnel client -b wss://tunnel.example.com,wss://backup.example.net <ssh-server>:22
  ```

## What gets through

We tried these in bridge mode with Chrome and proxies of our own, not on every
real network:

| The network | Works |
| --- | --- |
| Proxy with a password, that only allows port 443 | Yes |
| Proxy that closes connections after 20 seconds of silence | Yes |
| Proxy that decrypts the traffic to inspect it | Yes, but it can read what isn't encrypted by itself, as SSH is |
| `ws://` on port 7800, where only port 443 is allowed | No, use `wss://` |
| Network that refuses WebSockets, or ignores them | Yes, with plain HTTP. The client changes to it by itself |
| Proxy that holds back what it didn't receive completely | Yes, with plain HTTP, but slower |

If it doesn't work, the client and the bridge page tell
[what went wrong](/how-to/troubleshooting).
