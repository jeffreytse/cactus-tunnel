---
title: SSH through the browser
description: Use SSH from a network that blocks port 22, through your web browser, and turn it into a SOCKS5 proxy for your whole system.
---

# SSH through the browser

You need a running [tunnel server](/guide/getting-started#_2-start-the-server).

## Open a shell

Start the client with your SSH server as the target, and keep it running:

```shell
cactus-tunnel client -b ws://<server>:7800 <ssh-server>:22
```

Then connect in another terminal:

```shell
ssh -p 7700 <user>@localhost
```

To log in to the machine that runs the tunnel server, use `localhost:22` as the
target.

## Copy files

`scp` and `sftp` take the port with a capital `-P`:

```shell
scp -P 7700 file.txt <user>@localhost:
```

## Browse through a SOCKS5 proxy

SSH can turn the connection into a proxy:

```shell
ssh -p 7700 -D 3128 -C -N <user>@localhost
```

- `-D 3128` opens a SOCKS5 proxy on port 3128 of your machine
- `-C` compresses the data
- `-N` doesn't run a command, and only forwards

Then set `localhost:3128` as the SOCKS5 proxy of your system or browser.

::: tip Keep the bridge out of the proxy
The bridge page must reach the tunnel server without the proxy, or the tunnel
would have to run through itself. Add the address of the tunnel server to the
exceptions of the proxy, or use the proxy in another browser.
:::
