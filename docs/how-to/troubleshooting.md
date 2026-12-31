---
title: Troubleshooting
description: What to do when a Cactus Tunnel connection closes at once, the bridge page doesn't connect, or a hidden browser tab loses connections.
---

# Troubleshooting

The client prints why a connection fails, and the bridge page shows it too. For
more detail, start both the server and the client with `-v`.

<Unreleased since="0.5.0">

The messages below. With version 0.4.0, use `-v`.

</Unreleased>

## `can't reach the tunnel server`

In bridge mode, press **Check the connection** on the bridge page first. It tells
what gets through to the server.

- **The server doesn't run**, or its firewall blocks the port.
- **Your network blocks it.** Try [port 443 with `wss://`](/how-to/strict-networks).
- **The certificate isn't trusted.** Open the address of the server in the same
  browser, with `https://` instead of `wss://`, to see what is wrong with it.
- **A proxy is in the way.** In direct mode, set
  [`HTTPS_PROXY`](/manual#proxy), or add `-b` to use the one of the browser.
- **The proxy refused.** `407` means that it wants a password, or another one.
  If it needs a Windows login, add `-b`. With `403`, it doesn't allow the address
  or the port of the server.

If it says `Plain HTTP failed too`, no protocol gets through. In direct mode, try
`-b`, as the browser may be allowed to do more. An answer of `404` comes from a
server of version 0.4.0 or older, which doesn't know plain HTTP. Update it.

## `refused by the tunnel server`

The secrets differ, or only one side has one. Set the same `CT_SECRET` on both.
If the server `did not ask for the secret`, it has version 0.4.0 or older. Update
it.

## `the tunnel server can't reach the target`

The tunnel server connects to the target, so the target has to be reachable from
there, not from your machine. An IPv6 address as the target doesn't work yet. Use
a name or an IPv4 address. A server of version 0.4.0 or older doesn't send this
message, and the connection just closes.

## The connection hangs in bridge mode

The client waits for the bridge page. Open the address that it printed, such as
`http://localhost:7900`, and keep only one tab with it.

Open the page by IP address, `localhost`, the name of the machine, or the name
given with `--bridge-hostname`. It can't connect under other names.

## Connections break while the tab is hidden

Chrome can freeze hidden tabs to save energy. Open connections are lost then, and
new ones wait until you look at the tab again. In the performance settings of
Chrome, add the address of the bridge page to the sites that always stay active.

## Only 120 connections work at once

The tunnel server has version 0.4.0 or older. Update it.

## Something else

[Open an issue](https://github.com/jeffreytse/cactus-tunnel/issues) with the
output of both sides. Remove addresses that you want to keep private.
