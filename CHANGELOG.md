# Changelog

## [0.5.0](https://github.com/jeffreytse/cactus-tunnel/compare/v0.4.0...v0.5.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* to open the bridge page from another device, add `--bridge-hostname 0.0.0.0` (or set `CT_BRIDGE_HOSTNAME`), and restrict who can reach its port.

### ✨ Features

* carry many bridge connections over a few links ([#25](https://github.com/jeffreytse/cactus-tunnel/issues/25)) ([5fe589c](https://github.com/jeffreytse/cactus-tunnel/commit/5fe589c62e4ddf97309c052671e9d63bcbc358a9))
* connect in the way that works ([#38](https://github.com/jeffreytse/cactus-tunnel/issues/38)) ([8958b02](https://github.com/jeffreytse/cactus-tunnel/commit/8958b027fc18e3af678e47435e1ba20e2bd35f0e))
* protect the tunnel server with a shared secret ([#29](https://github.com/jeffreytse/cactus-tunnel/issues/29)) ([2c687cf](https://github.com/jeffreytse/cactus-tunnel/commit/2c687cf535d9515d1b3897b9d074a6be2ae85b98))
* reach the server through a proxy in direct mode ([#37](https://github.com/jeffreytse/cactus-tunnel/issues/37)) ([89e2d47](https://github.com/jeffreytse/cactus-tunnel/commit/89e2d47742e65fa4a8c4476945d59a59b71e44ea))
* tell why a connection fails ([#35](https://github.com/jeffreytse/cactus-tunnel/issues/35)) ([208c978](https://github.com/jeffreytse/cactus-tunnel/commit/208c9788f8e4f0c059aab915aa1d9990cb952df7))
* try several servers, and check the way to them ([#39](https://github.com/jeffreytse/cactus-tunnel/issues/39)) ([df94227](https://github.com/jeffreytse/cactus-tunnel/commit/df94227a0c6c2a33e8c9382f02fc0d5641bafbec))


### 🐛 Bug Fixes

* keep other websites from acting as the bridge ([#27](https://github.com/jeffreytse/cactus-tunnel/issues/27)) ([ce9ee94](https://github.com/jeffreytse/cactus-tunnel/commit/ce9ee94311bc485e239c66ca97a3cdc66d12f866))
* prevent misbehaving peers from crashing the process ([716cf16](https://github.com/jeffreytse/cactus-tunnel/commit/716cf1601f767cf5edf65daa0abd90d1990e65c3))
* prevent misbehaving peers from crashing the process ([49702b9](https://github.com/jeffreytse/cactus-tunnel/commit/49702b9582e22d28bada55c1f18a01f2062180df))
* serve many connections at once in bridge mode ([#24](https://github.com/jeffreytse/cactus-tunnel/issues/24)) ([8d164ba](https://github.com/jeffreytse/cactus-tunnel/commit/8d164ba2c1e08915ca63e6d74c85efb9739ef2b8))
* serve the bridge page only to the own machine ([#40](https://github.com/jeffreytse/cactus-tunnel/issues/40)) ([2f1661e](https://github.com/jeffreytse/cactus-tunnel/commit/2f1661e2004fea46312af368fc05c161f61e7d82))
* stop buffering without limit when a receiver is slow ([#23](https://github.com/jeffreytse/cactus-tunnel/issues/23)) ([627b7df](https://github.com/jeffreytse/cactus-tunnel/commit/627b7df9bcda65cd4597ef7f6b0d778647e7dcf5))
* update dependencies with known vulnerabilities ([#28](https://github.com/jeffreytse/cactus-tunnel/issues/28)) ([0cadeb4](https://github.com/jeffreytse/cactus-tunnel/commit/0cadeb4824d880f49583d7511683d48069421fb1))


### ⚡ Performance

* mask WebSocket data natively where possible ([#26](https://github.com/jeffreytse/cactus-tunnel/issues/26)) ([752aa29](https://github.com/jeffreytse/cactus-tunnel/commit/752aa29efa0b9cdbee979dcc8b4612e9ac9fbe62))
