# Contributing

Thanks for helping! For how to install, build and test, see
[Contributing in the README](README.md#-contributing).

## Branches

The project follows gitflow:

| Branch | Start from | Merge into | How |
| --- | --- | --- | --- |
| `feature/*` | `develop` | `develop` | squash merge |
| `hotfix/*` | `main` | `main`, then `main` into `develop` | squash merge, then merge commit |
| `develop` | | `main`, when releasing | **merge commit** |

## Pull requests

- One topic per pull request, with a clear title in the
  [Conventional Commits](https://www.conventionalcommits.org/) style, e.g.
  `fix: close idle tunnels` or `feat: support IPv6 targets`.
- Say what changed and why. Link the issue it fixes.
- Make sure `npm run test:coverage` and `npm run lint` pass. CI will check
  them again.

The title matters: pull requests are squash-merged, so it becomes the commit
message, and releases are made from those messages. A check on each pull
request makes sure it follows the format. Pick the type by what users get:

| Type | Use for | Release |
| --- | --- | --- |
| `feat` | a new feature | next minor version |
| `fix` | a bug fix | next patch version |
| `perf` | a speed-up | next patch version |
| `feat!` / `fix!` | a breaking change | next minor version while below 1.0 |
| `docs`, `test`, `ci`, `build`, `refactor`, `style`, `chore` | everything else | none |

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please),
only when a maintainer decides to release:

1. Open a pull request from `develop` to `main`, and merge it with a **merge
   commit**. A squash would hide the `feat` and `fix` commits that make the
   version and the changelog.
2. Run the workflow by hand: Actions → release-please → Run workflow, or
   `gh workflow run release-please.yml`. It opens, or updates, a pull request
   titled `chore(main): release X.Y.Z` with the next version, worked out from
   the commits since the last release, and its section of `CHANGELOG.md`. To
   choose the version yourself, add `-f version=1.0.0`.
3. Merge that pull request. The workflow then creates the `vX.Y.Z` tag and
   the GitHub release, tests the package and stages it on npm, and merges
   `main` back into `develop`.
4. Approve the staged version on [npmjs.com](https://www.npmjs.com/package/cactus-tunnel),
   or with `npm stage list cactus-tunnel` and `npm stage approve <stage-id>`.
   This asks for two-factor authentication. Nobody can install the version
   before that, so do it soon after the GitHub release appears.
5. Edit the GitHub release to polish the introduction and the highlights.

Don't edit `CHANGELOG.md` or the version in `package.json` by hand:
release-please would overwrite it.

If staging on npm fails, fix the cause and re-run the failed jobs of that
workflow run. A version that is already published is skipped. One that is
already staged can't be staged again until it is rejected.

### Preview

Each push to `develop` that passes the tests replaces the package of the
[preview](https://github.com/jeffreytse/cactus-tunnel/releases/tag/preview), a
GitHub prerelease that people can install to try what is coming. This needs no
approval, and nothing is put on npm.

### Website

The website is made from the Markdown files in `docs/` by
[VitePress](https://vitepress.dev). To see your changes:

```shell
cd docs
npm install
npm run dev
```

It is deployed from `develop`, so that it shows what is coming. Mark what the
released version doesn't have yet, with the version that will bring it. The mark
disappears by itself after that release:

```md
<Unreleased since="0.5.0">

The shared secret. Version 0.4.0 ignores it.

</Unreleased>
```

### Setup

These are needed once:

- **npm**: in the [package's settings](https://www.npmjs.com/package/cactus-tunnel/access),
  add a GitHub Actions trusted publisher with the user `jeffreytse`, the
  repository `cactus-tunnel` and the workflow `release-please.yml`. Leave
  the allowed actions unchecked: staging is always allowed, and a workflow that
  someone took over can't publish then. No token is stored in this repository.
- **Website**: in the settings of the repository, choose GitHub Actions as the
  source of GitHub Pages, which lets the default branch deploy. Set the custom
  domain to `cactus-tunnel.jeffreytse.net`, which needs a `CNAME` record that points
  to `jeffreytse.github.io`.
- **Optional**: a `RELEASE_PLEASE_TOKEN` secret, holding a fine-grained token
  with read and write access to the contents, issues and pull requests of this
  repository. With it CI runs on the release pull request. Without it the
  tests only run before publishing to npm.
