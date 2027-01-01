---
name: 🐞 Bug
about: File a bug/issue
title: "[BUG] <title>"
labels: bug
assignees: ""
---

<!--
TIP: Please search to see if an issue already exists for the bug you encountered.
-->

<!--
TIP: Please report security problems privately as described in SECURITY.md
(https://github.com/jeffreytse/cactus-tunnel/blob/develop/SECURITY.md), not here.
-->

<!--
TIP: Issues are public. Replace secrets, passwords, and the names and addresses
of your servers, also in logs and screenshots.
-->

<!-- TIP: Hit 'Preview' for a more readable version of this template -->

## General information

<!-- TIP: `cactus-tunnel --version` prints the version. Look on both machines. -->

- Client version: <!-- e.g. 0.5.0 -->
- Server version: <!-- e.g. 0.5.0 -->
- Client operating system: <!-- e.g. Windows 11, macOS 15, Ubuntu 24.04 -->
- Server operating system:
- Node.js version: <!-- `node --version` -->
- Mode: <!-- direct, or bridge (-b) -->
- Browser, in bridge mode: <!-- e.g. Chrome 140 -->

## Configuration

<!-- The commands you run, and the CT_* and *_PROXY variables you set -->

Server:

```shell
cactus-tunnel server
```

Client:

```shell
cactus-tunnel client ws://<server>:7800 <target>:22
```

## Network

<!--
What is between the client and the server? For example:

- a reverse proxy or a CDN in front of the server (Caddy, nginx, Cloudflare...)
- a company proxy or firewall, or a login page
- nothing, both are on the same network
-->

## Basic examination

<!-- Check all that apply [x] -->

- [ ] I have read through the [troubleshooting](https://cactus-tunnel.jeffreytse.net/how-to/troubleshooting) page
- [ ] I have the latest version on both the server and the client
- [ ] I can reach the target from the machine of the server, without the tunnel
- [ ] I have tried the other mode (with and without `-b`) <!-- say below if it works -->
- [ ] I have tried `--protocol websocket` and `--protocol http` <!-- say below if one works -->

## Problem description

<!-- This is a summary description on the problem -->

## Reproduction steps

1.
2.
3.

## Expected behavior

<!-- What should happen? -->

## Actual behavior

<!-- What happens instead? Include any error message printed. -->

## Logs

<!--
Start both the server and the client with `-v`, and paste what they print around
the problem. If it can't connect in bridge mode, also press "Check the connection"
on the bridge page, and add what it says.
-->

```
```

## Screenshots

<!-- Optional: for problems with the bridge page. -->
