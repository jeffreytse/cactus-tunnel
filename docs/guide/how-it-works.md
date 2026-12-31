---
title: How it works
description: How Cactus Tunnel carries TCP over WebSocket through a web browser, what bridge mode and direct mode are, and how fast it is.
---

# How it works

The client listens on a port of your own machine. Whatever connects to it
comes out at the tunnel server, which connects to your target. In between, the
data travels over WebSocket.

## Bridge mode and direct mode

The only difference is who connects to the tunnel server:

| Mode | Path of your data |
| --- | --- |
| Bridge (`-b`) | your app → client → **browser** → tunnel server → target |
| Direct | your app → client → tunnel server → target |

Use **bridge mode** where only the browser gets out. The client serves a page
on your own machine. That page opens one WebSocket to the client and one to the
tunnel server, and passes the data between them.

Use **direct mode** where the client can reach the server by itself. It is
simpler, as no browser has to stay open.

## Many connections over a few links

Browsers limit how many WebSockets they open. So bridge mode carries all your
connections over four links between the client and the server. A new connection
doesn't wait for a new WebSocket, and a slow one doesn't hold up the others.

This needs a server newer than version 0.4.0. With an older one every connection
gets a WebSocket of its own, and at most 120 work at once.

## Speed

<Unreleased since="0.5.0">

These speeds. Version 0.4.0 is slower.

</Unreleased>

We measured bridge mode with Chrome and both ends of the tunnel on one Mac:

| What | Result |
| --- | --- |
| Download through the browser | about 550 MB/s |
| Opening 100 connections, with a round trip of 100 ms | about 0.2 s |
| Connections at once in the browser tests | 400 |

Your network will be slower than that, and then it sets the speed. A hidden tab
was as fast as a visible one.
