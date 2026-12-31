# Security policy

## Supported versions

Only the [latest release](https://github.com/jeffreytse/cactus-tunnel/releases/latest)
gets security fixes. Please update before you report a problem, and check that it
is still there.

## Report a vulnerability

Please don't open a public issue or pull request for it. Write to
<hello@jeffreytse.net> instead, with "cactus-tunnel security" in the subject, and
include:

- the version, and whether it is the server, the client or the bridge page
- the steps to reproduce it, or a small example
- what an attacker can do with it, and what they need for that

Leave out real secrets, addresses and traffic. Please keep the problem private
until a fixed version is released. You are credited in the release notes, if you
want.

## What counts

For example:

- connecting through a server without knowing its shared secret
- another website taking over the bridge page
- reading the shared secret, or changing the target of a connection
- crashing the server or the client from the network

These are known limits, not vulnerabilities:

- A server without a shared secret serves everyone who can reach it.
- The tunnel doesn't encrypt by itself. Use `wss://`, or a protocol that is
  encrypted, such as SSH.
- Whoever can reach the bridge port can act as the bridge, if you open that port
  to other devices.

See [Protect the server](https://cactus-tunnel.jeffreytse.net/how-to/security) for
how to run it safely.
