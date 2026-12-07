---
name: gate-check
description: Run Darz's gate check on a GitHub repository, read-only, to see whether an AI coding agent can change the rules that judge its work (edit its own CI, loosen its own tests, approve or merge its own pull request), and report each check row as pass, fail, unverifiable or context, kept apart. Use when the user asks whether a repository's review gate holds against coding agents, or whether an agent can bypass branch protection, rulesets, CODEOWNERS or required checks.
allowed-tools: Bash(npx -y @barglabs/darz@0.6.2:*)
---

# The gate check

The gate check asks one question: can an AI coding agent change, approve, bypass or report on the
gate that reviews its own work? It reads a GitHub repository's settings and files over the GitHub API
and reports `pass`, `fail` or `unverifiable` for each check, with the setting or file it read. It
fails closed when it cannot decide and uses no AI model. It has no MCP server: you run it as a
command.

## When to run it

Run it when the user wants to know whether a repository stops coding agents from:

- editing their own CI;
- loosening their own tests;
- approving their own pull request;
- merging their own pull request.

Do not present it as a security audit or a supply-chain score. It answers only the question above.

## How to run it

1. Get the repository as `owner/name`, and ask the user which accounts or GitHub Apps their agents
   work as, if they know. Without them, checks 3, 4 and 6 come out `unverifiable`
   (`no_agent_identities`).
2. Run, from a scratch directory, so the outputs do not land in a checkout you care about:

   ```sh
   npx -y @barglabs/darz@0.6.2 <owner/repo>
   ```

   Add `--agent <login>` once per user account an agent works as, and `--agent-app <slug>` once per
   GitHub App. Keep the version exactly `0.6.2`; never run another version or `latest`.
3. Do not add `--graphql-ruleset-roles` unless the user asks for it: it is the one option that sends
   POST requests (read-only GraphQL queries).
4. The token. Darz reads `GITHUB_TOKEN` from the environment it runs in, sends it only to the GitHub
   API, and never prints it. Never ask the user to paste a token into the conversation, and never put
   one on the command line. If no token is set, Darz reads anonymously and says so; say that the
   rows that needed it are `unverifiable` and that a token with Administration: read would let Darz
   read them.

Darz is read-only. It sends GET requests only and writes four files to `./darz-out`:
`darz-record.json`, `darz-record.json.sha256`, `darz-record.intoto.json` and `darz.sarif`.

## How to report the result

Read the rows from `darz-out/darz-record.json`: `checks[]`, each with `id`, `title`, `status`,
`reasons` and `context`, and `summary` with the counts of `pass`, `fail`, `unverifiable` and
`context`. Report them in four groups, kept apart, in this order:

- **fail**: the gate does not hold. Give each row's id, title and reasons as written.
- **unverifiable**: Darz could not decide. A read was refused or failed, or a field it needs was
  missing. Give the reasons. It is not a pass and not a fail; never count it as either.
- **pass**: the check holds on what Darz read.
- **context**: check 6 (`agent_merges_touching_gates`) is always context, and check 7
  (`lessons_hold`) is context when no lesson is in force. Context is never a pass or a fail; report
  it as information only.

Give the exit code with its meaning: `0` every check passed, `1` at least one failed, `2` none failed
but at least one is unverifiable, `3` the repository could not be read. A usage error exits `64` and
an internal error `70`; either means nothing was checked.

Never merge the groups into one score, never call an `unverifiable` row a pass, and never describe a
repository as safe because no row failed.
