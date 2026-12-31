---
title: Troubleshooting
description: What to do when a Cactus Tunnel connection closes at once, the bridge page doesn't connect, or a hidden browser tab loses connections.
---

# Troubleshooting

Start both the server and the client with `-v` first. They then print what
happens, including why a connection was refused.

## The connection closes at once

- **The secrets differ, or only one side has one.** The server prints
  `wrong secret!` or `has no secret!`. Set the same `CT_SECRET` on both.
- **The target can't be reached.** The tunnel server connects to it, so the
  target has to be reachable from there, not from your machine.
- **The target is an IPv6 address.** That doesn't work yet. Use a name or an
  IPv4 address.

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
