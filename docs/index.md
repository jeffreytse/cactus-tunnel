---
layout: home
title: Cactus Tunnel
titleTemplate: TCP tunnel over WebSocket and browser
description: SSH blocked, but the browser still works? Cactus Tunnel is a free, open source tool that carries any TCP connection over WebSocket, through your browser.

hero:
  name: Cactus Tunnel
  text: SSH blocked? Tunnel it through your browser
  tagline: Some networks let nothing out but the browser. Carry SSH, databases and any other TCP connection through a page in it.
  image:
    src: /logo.svg
    alt: Cactus Tunnel
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Install
      link: '#install'
    - theme: alt
      text: Star on GitHub
      link: https://github.com/jeffreytse/cactus-tunnel

features:
  - icon: 🌉
    title: Get out where only the browser can
    details: A page in your browser relays the traffic, so your terminal never has to reach the tunnel server.
    link: /guide/how-it-works
    linkText: How it works
  - icon: 🔌
    title: Use the tools you already have
    details: SSH, database clients, curl. They connect to a port on your own machine, and don't notice the tunnel.
    link: /how-to/databases-and-apis
    linkText: Databases and APIs
  - icon: 🧦
    title: Browse through a SOCKS5 proxy
    details: Tunnel to an SSH server, and one more command gives your whole system a way out.
    link: /how-to/ssh#browse-through-a-socks5-proxy
    linkText: Set up the proxy
  - icon: ⚡
    title: 550 MB/s through the browser
    details: Measured with Chrome and both ends on one Mac, so your network will be the limit. A hidden tab is as fast.
    link: /guide/how-it-works#speed
    linkText: What we measured
  - icon: 🔑
    title: Keep strangers out
    details: With a shared secret, the server only serves your clients. The secret itself never travels.
    link: /how-to/security
    linkText: Protect the server
  - icon: 📊
    title: See what goes through
    details: The bridge page shows the status, the bytes in both directions and the speed of the last hour.
    link: /guide/getting-started#_3-start-the-client
    linkText: The bridge page
---

<div class="home-section">

## Why not another WebSocket tunnel?

<div class="why-grid">
<div>

### It needs only the browser

With other tunnels, a program on your machine usually has to reach the
server by itself. Here the browser does that, so it also works where every
other program is blocked.

[See both modes →](/guide/how-it-works)

</div>
<div>

### Nothing to add to the browser

No extension and no account. The client opens a page, and the tunnel works
for as long as that tab is open.

[Questions before you start →](/guide/questions)

</div>
<div>

### Yours from end to end

You run the server and the client yourself. Both are the same small command
line tool, open source under the MIT license.

[Read the source →](https://github.com/jeffreytse/cactus-tunnel)

</div>
</div>

## Install {#install}

You need Node.js 22 or later on two machines: your own, and one outside that
can reach your target.

<Unreleased since="0.5.0">

The shared secret and the speeds on this page. Version 0.4.0 ignores `CT_SECRET`
and serves everyone, so restrict who can reach its port, for example with a
firewall.

</Unreleased>

::: code-group

```shell [Both machines]
npm install -g cactus-tunnel
```

```shell [Server]
export CT_SECRET=<your-secret>
cactus-tunnel server
```

```shell [Client]
export CT_SECRET=<your-secret>
cactus-tunnel client -b ws://<server>:7800 <target>:22
```

```shell [Connect]
ssh -p 7700 <user>@localhost
```

:::

<p class="next-cta">
First time? <a href="/guide/getting-started">Follow the guide step by step →</a>
</p>

</div>
