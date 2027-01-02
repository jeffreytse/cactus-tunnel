---
title: How it works
description: How Cactus Tunnel carries TCP over WebSocket through a web browser, what bridge mode and direct mode are, and how fast it is.
---

# How it works

The client listens on a port of your own machine. Whatever connects to it
comes out at the tunnel server, which connects to your target. In between, the
data travels over WebSocket, or as plain HTTP requests where that is blocked.

## Bridge mode and direct mode

The only difference is who connects to the tunnel server:

| Mode | Path of your data |
| --- | --- |
| Bridge (`-b`) | your app → client → **browser** → tunnel server → target |
| Direct | your app → client → tunnel server → target |

Use **bridge mode** where only the browser gets out. The client serves a page,
which you open in that browser. That page opens one WebSocket to the client and
one to the tunnel server, and passes the data between them.

Use **direct mode** where the client can reach the server by itself. It is
simpler, as no browser has to stay open.

## Both directions

The browser only makes outgoing connections, so it can stand between a client and
a server on either side of a firewall. The browser always runs inside the
restricted network. Where the other two run depends on what you want to reach.

**External resources from inside.** The client runs next to the browser, and the
server outside:

```
inside                    |  outside
app → client → browser  --|->  server → external target
```

**Internal resources from outside.** The server runs inside, where it can reach
the target, and the client outside. The browser opens the page of the client, and
connects it to the server:

```
outside         |  inside
app → client  <-|--  browser → server → internal target
```

The arrow at the firewall shows who opens the connection. Data flows both ways.
See [how to get started](/guide/getting-started) with the first one, and
[how to reach internal resources](/how-to/internal-resources) with the second.

## Many connections over a few links

Browsers limit how many WebSockets they open. So bridge mode carries all your
connections over four links between the client and the server. A new connection
doesn't wait for a new WebSocket, and a slow one doesn't hold up the others.

This needs a server newer than version 0.4.0. With an older one every connection
gets a WebSocket of its own, and at most 120 work at once.

## Where WebSockets are blocked

<Unreleased since="0.5.0">

Plain HTTP. Version 0.4.0 only knows WebSockets.

</Unreleased>

Some networks refuse WebSockets, or let them wait forever. The client notices,
and changes to plain HTTP by itself: one long download brings the data from the
server, and small uploads take yours there. If a proxy holds the download back,
the client asks again and again instead, which is slower. Nothing gets lost if a
request fails, as both sides count what arrived.

All connections share a single link then. See
[how to choose a protocol yourself](/manual#protocol).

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
