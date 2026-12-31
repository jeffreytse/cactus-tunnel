---
title: Questions
description: Can you use SSH when port 22 is blocked? Do you need your own server, or a browser extension? Answers before you set up a browser tunnel.
---

# Questions

## Can I use SSH when port 22 is blocked?

Yes. The connection leaves your machine as a WebSocket to the tunnel server, on
a port that you choose. The server then connects to your SSH server on port 22.
See [SSH through the browser](/how-to/ssh).

## Do I need a server of my own?

Yes, a machine outside the network that can reach your target, such as a small
virtual server.

## Do I have to install something in the browser?

No. The client serves a page and opens it for you. The tunnel works for as long
as that tab is open.

## Does it work behind a company proxy?

Yes, for most of them. Where WebSockets are blocked, it changes to plain HTTP
requests by itself. The browser uses its own proxy settings
in bridge mode, and direct mode can use an HTTP proxy too. Put the server on port 443 with a `wss://` address, as shown in
[Strict networks](/how-to/strict-networks).

## Does the tab have to stay in front?

No, a hidden tab was as fast in our tests with Chrome. Chrome can freeze hidden
tabs to save energy, though. See
[how to prevent that](/how-to/troubleshooting#connections-break-while-the-tab-is-hidden).

## Is my traffic encrypted?

Not by the tunnel itself. SSH encrypts its own traffic. For anything else, see
[Encrypt the traffic](/how-to/security#encrypt-the-traffic).

## What does it cost?

Nothing. It is open source under the MIT license, and you run every part of it
yourself.
