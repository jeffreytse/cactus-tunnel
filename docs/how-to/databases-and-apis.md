---
title: Databases and APIs
description: Reach a remote database or a blocked HTTP API through your browser. Your usual tools connect to a local port.
---

# Databases and APIs

Anything that speaks TCP works the same way: the client gets a target, and your
tool connects to port 7700 of your own machine. Keep the client running, and use
another terminal for the tool.

## PostgreSQL

```shell
cactus-tunnel client -b ws://<server>:7800 <db-server>:5432
```

```shell
psql -h localhost -p 7700 -U <user> <database>
```

## MySQL

```shell
cactus-tunnel client -b ws://<server>:7800 <db-server>:3306
```

`localhost` would make the MySQL client use a socket file, so give it the IP
address:

```shell
mysql -h 127.0.0.1 -P 7700 -u <user> -p
```

## An HTTP API

```shell
cactus-tunnel client -b ws://<server>:7800 ip-api.com:80
```

```shell
curl http://localhost:7700/json/8.8.8.8
```

For HTTPS the name has to match the certificate, so tell `curl` where to find
it:

```shell
cactus-tunnel client -b ws://<server>:7800 api.github.com:443
```

```shell
curl --connect-to api.github.com:443:localhost:7700 https://api.github.com/zen
```

## Several targets at once

A client has one target. Start one for each, with ports of their own:

```shell
cactus-tunnel client -b -p 7701 -bp 7901 ws://<server>:7800 <db-server>:5432
```
