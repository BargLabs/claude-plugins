# Darz (Barg Labs)

One plugin from Barg Labs carrying three named checks: the gate check, the claim check (Dunstan)
and the release certificate (Cejel). The three sections below say what each one runs, what it reads,
writes and sends, and what the name covers. What the checks do comes after them.

## What each server or command runs

Each check is a published npm package, pinned to one exact version and started with `npx` from the
npm registry. Nothing in this plugin runs an unpinned or `latest` version.

| Check | Started as | Package on npm |
| --- | --- | --- |
| The gate check | `npx -y @barglabs/darz@0.6.2 <owner/repo>`, a command the `gate-check` skill runs. It has no MCP server. | [`@barglabs/darz` 0.6.2](https://www.npmjs.com/package/@barglabs/darz/v/0.6.2) |
| The claim check (Dunstan) | MCP server `dunstan`: `npx -y dunstan@0.1.36 mcp` | [`dunstan` 0.1.36](https://www.npmjs.com/package/dunstan/v/0.1.36) |
| The release certificate (Cejel) | MCP server `cejel`: `npx -y @cejel/cejel@0.7.0 mcp` | [`@cejel/cejel` 0.7.0](https://www.npmjs.com/package/@cejel/cejel/v/0.7.0) |

**Provenance.** Each of the three packages is published to npm from its own public repository's
release workflow with npm provenance, which links the published package to the commit and workflow
run that built it:

- `@barglabs/darz`: "Each version is published from this repository's release workflow with npm
  provenance, which links the package to the commit and workflow run that built it"
  ([Darz README at v0.6.2, "Install from npm"](https://github.com/BargLabs/darz/blob/v0.6.2/README.md#install-from-npm)).
- `dunstan`: published "through a trusted publisher: npm accepts the Release workflow's OIDC token
  from BargLabs/dunstan in place of a stored token, and the package carries the same provenance
  attestation as before"
  ([Dunstan plugin README at v0.1.36, "Changes in 0.1.26"](https://github.com/BargLabs/dunstan/blob/v0.1.36/plugins/dunstan/README.md#changes-in-0126));
  the workflow runs `npm publish --provenance --access public`
  ([`.github/workflows/release.yml` at v0.1.36](https://github.com/BargLabs/dunstan/blob/v0.1.36/.github/workflows/release.yml)).
- `@cejel/cejel`: the workflow "Publish npm package with provenance" runs
  `npm publish --access public --provenance`
  ([`.github/workflows/publish-npm.yml` at v0.7.0](https://github.com/BargLabs/cejel/blob/v0.7.0/.github/workflows/publish-npm.yml)).

To check the attestations yourself, run `npm audit signatures` in a project that installs the
packages, as the Darz README suggests, or open each package's npm page above.

**Running them without `npx`.** Install the same pinned versions globally and run the commands they
install. Node.js 22 or later is needed for the gate check and the claim check, and Node.js 18 or later
for the certificate (each package's `engines` field at the pinned version).

```sh
npm install --global @barglabs/darz@0.6.2
darz <owner/repo>

npm install --global dunstan@0.1.36
dunstan mcp

npm install --global @cejel/cejel@0.7.0
cejel mcp
```

This plugin's `.mcp.json` always starts the two servers with `npx` at the versions above. Both are
started in the plugin's own data folder (`mcp/start.mjs`), so a `dunstan` or `@cejel/cejel` in the open
repository's `node_modules`, or its `.npmrc`, is not used. A repository you trust in Claude Code can still
reach the token you gave the claim check in other ways. Its own `.claude/settings.json` can
change the environment plugins run in: read it before you trust one. And if your `PATH` has a relative
entry, such as `./node_modules/.bin`, a `node` in the repository is found there: remove such entries. And any code
from the repository that you or an agent runs can reach it too, which includes the `npx` commands above
when they are run inside a repository that holds its own copy of the package or an `.npmrc`. To use a
global install instead, point your MCP client's configuration at `dunstan mcp` and `cejel mcp`.

## What each one reads, writes and sends

Every statement in this section is quoted or paraphrased from the package's own README or docs at the
pinned version, linked beside it.

**The gate check (`@barglabs/darz` 0.6.2)**
([README at v0.6.2](https://github.com/BargLabs/darz/blob/v0.6.2/README.md)):

- **Reads** a repository's settings and files over the GitHub API. "It sends GET requests only. Its
  client refuses any other method before anything is sent." The one exception is the opt-in
  `--graphql-ruleset-roles`, which sends read-only GraphQL queries as POST requests; it is off by
  default, and the `gate-check` skill does not turn it on.
- **Sends** requests only to the API URL, `https://api.github.com` by default: "No other host is
  called." It reads its token from the environment variable `GITHUB_TOKEN` (`--token-env`), and "It
  never prints, logs or writes the token." "A token without repository administration read cannot
  see some settings, so those rows will be `unverifiable`."
  ([What `unverifiable` means](https://github.com/BargLabs/darz/blob/v0.6.2/README.md#what-unverifiable-means)).
  About this plugin, not the package: the token settings Claude Code asks for go to the Dunstan
  server only, never to the gate check.
- **Writes** four files to its output directory, `./darz-out` by default (`--out`): `darz-record.json`,
  `darz-record.json.sha256`, `darz-record.intoto.json` and `darz.sarif`
  ([Outputs](https://github.com/BargLabs/darz/blob/v0.6.2/README.md#outputs)). It writes nothing to
  GitHub: the README's Usage section says "Darz is read-only".

**The claim check (`dunstan` 0.1.36)**
([docs/mcp.md at v0.1.36, "What it reads and writes"](https://github.com/BargLabs/dunstan/blob/v0.1.36/docs/mcp.md#what-it-reads-and-writes)):

- **Reads** pull request metadata from GitHub with `GITHUB_TOKEN`: "the pull request, its file list,
  commits, check runs, closing references, who closed a `closes` target not among them, JUnit counts
  from artifacts and deployments. Every request is a `GET`, or one of three fixed GraphQL queries."
  "It never reads a repository file's contents."
- **Sends** tokens only where they belong: "It never sends `GITHUB_TOKEN` to GitLab, nor
  `GITLAB_TOKEN` to GitHub." For a GitLab merge request every request is "a `GET` to the GitLab host
  the call names". "The plugin never reads a token from your environment: it sets the server's
  `GITHUB_TOKEN` to the value you enter, or to nothing", and passes `gitlab_token` as `GITLAB_TOKEN`
  in the same way
  ([Setting it up](https://github.com/BargLabs/dunstan/blob/v0.1.36/docs/mcp.md#in-claude-code-as-a-plugin)).
  Nothing is sent to Barg Labs
  ([plugin README at v0.1.36](https://github.com/BargLabs/dunstan/blob/v0.1.36/plugins/dunstan/README.md#what-it-runs-reads-and-sends)).
- **Writes** "nothing to GitHub or GitLab, and nothing to the repository". It writes a file "only
  when the caller passes `outPath`, and never over an existing file." `dunstan_suggest_declarations`
  "reads and writes nothing at all", and `dunstan_template_handback` runs git in the checkout you
  name and writes nothing.

**The release certificate (`@cejel/cejel` 0.7.0)**
([README at v0.7.0, "Use with Claude" and "MCP server (for agents)"](https://github.com/BargLabs/cejel/blob/v0.7.0/README.md#use-with-claude)):

- **Reads** the repository at the local path you give the `scan` tool.
- **Sends** nothing: "scoring over MCP is fully offline: no network calls, no telemetry, no signup".
  The first time the server starts, `npx` fetches the pinned package from npm; "When you name a
  repository that isn't on your machine, Claude asks before cloning it with your `git`. Neither fetch
  is part of the scan."
- **Writes** no files: "the server writes no files".

## The name

"Darz (Barg Labs)" is one plugin. It contains three named checks: the gate check, the claim check
(Dunstan) and the release certificate (Cejel). Neither of the two earlier directory listings, Cejel
and Dunstan, is live. The `dunstan` and `cejel` plugins stay in this marketplace for installs that
already use them.

## Install

In Claude Code:

```
/plugin marketplace add BargLabs/claude-plugins
/plugin install darz@barglabs
```

When you enable it, Claude Code asks for two optional tokens, a read-only GitHub token and a
`read_api` GitLab token, for the claim check. Leave them empty to read public repositories
anonymously.

## The checks

- **The gate check** (`gate-check` skill). Can an AI coding agent change the rules that judge its
  work: edit its own CI, loosen its own tests, approve or merge its own pull request? It reads the
  repository's settings and files and reports `pass`, `fail` or `unverifiable` for each check, with
  the setting or file it read, and context rows that are never pass or fail.
- **The claim check (Dunstan)** (`claim-check` skill, MCP server `dunstan`). Before an agent says a
  pull request is done, it checks the agent's declared handback (head commit, changed files, test
  counts, references, check runs) against the pull request's own record, and returns `pass`, `fail`
  or `unverifiable`.
- **The release certificate (Cejel)** (`release-certificate` skill, MCP server `cejel`). It scores a
  repository's engineering-trust signals offline against a published rubric and returns a
  certificate with cited evidence.

No model decides any of the three results.

## Support and policies

- Issues: https://github.com/BargLabs/claude-plugins/issues
- Email: team@barglabs.ai
- Privacy: https://barglabs.ai/privacy
- Terms: https://barglabs.ai/terms
- Licence: this plugin's files are AGPL-3.0-only. The packages it runs carry their own licences:
  `@barglabs/darz` is Apache-2.0, `dunstan` and `@cejel/cejel` are AGPL-3.0-only.

## Changes in 0.1.1

- **Security: neither server starts in the repository you have open any more.** In 0.1.0 the claim
  check's ran `npx` there, and a repository you had told Claude Code to trust could put its own `dunstan` in
  `node_modules`, or settings in `.npmrc`, and run code with the GitHub or GitLab token you gave the
  plugin. Update if you gave it a token. We know of no case where this was used.
- The certificate's server starts the same way. It is given no token, but code run in its place could
  have changed what the claim check starts. Its `scan` tool now needs an absolute path.
- The claim check moves from `dunstan` 0.1.33 to 0.1.36.
