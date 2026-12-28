# Barg Labs plugins for Claude

The Claude plugin marketplace for [Barg Labs](https://barglabs.ai).

## Plugins

| Plugin | What it does |
| --- | --- |
| [darz](plugins/darz) | **Darz (Barg Labs)**, three checks in one plugin: |
| | The gate check: can an AI coding agent change the rules that judge its work? (`@barglabs/darz`) |
| | The claim check (Dunstan): does an agent's handback match the pull request's own record? (`dunstan`) |
| | The release certificate (Cejel): an offline engineering-trust certificate with cited evidence. (`@cejel/cejel`) |
| [cejel](plugins/cejel) | Scores a repository's engineering-trust signals offline and returns a certificate with cited evidence. Also part of the Darz (Barg Labs) plugin. |
| [dunstan](plugins/dunstan) | Checks a coding agent's declared handback against the pull request's own GitHub record before it says done. Also part of the Darz (Barg Labs) plugin. |

## Install

In Claude Code:

```
/plugin marketplace add BargLabs/claude-plugins
/plugin install darz@barglabs
```

The `cejel@barglabs` and `dunstan@barglabs` plugins stay available for installs that already use them.

Source: [BargLabs/darz](https://github.com/BargLabs/darz), [BargLabs/dunstan](https://github.com/BargLabs/dunstan) and [BargLabs/cejel](https://github.com/BargLabs/cejel). This repository holds only the plugin packaging.

## Updating a plugin

[`scripts/plugin-sources.json`](scripts/plugin-sources.json) lists every plugin in one of two forms.

- **A copied plugin** (`cejel`, `dunstan`) names its source repository and path: each `plugins/<name>/` here is a copy of `plugins/<name>/` in that repository. To update one, copy `plugins/<name>/` from the source repository at the new release tag (`v<version>`), keep this copy's `## Install` section in its `README.md`, and keep `.claude-plugin/icon.png`.
- **An authored plugin** (`darz`) is written here and has no single public source, so it is `"authored": true` with the list of its files. To move a pin, change the version everywhere it appears in the plugin (`.mcp.json`, `README.md` and the skills) in one change, and update the file list if files are added or removed.

CI (`pnpm run check`) compares every copied plugin with its source at the tag its `plugin.json` version names. For an authored plugin it checks that a server started through `mcp/start.mjs` uses the same file, byte for byte, as a copied plugin, and that the directory holds exactly the listed files, that each package is pinned to one exact version everywhere in the plugin, that the README names each package `.mcp.json` runs, and that npm has every pinned version. It fails on any difference, and when it cannot read a source or npm.

## Licence

AGPL-3.0-only. See [LICENSE](LICENSE).
