#!/usr/bin/env bash
# The pre-dispatch gate the goal runner (BargLabs/alfred scripts/run-goal-stream.sh) runs on this
# repository's origin/main before it starts an agent, and refuses to dispatch without.
#
# WHAT THIS CHECKS, exactly: every JSON file the marketplace serves parses, and the marketplace and
# its plugins agree. Each plugin entry in .claude-plugin/marketplace.json has a source directory
# holding .claude-plugin/plugin.json and .mcp.json; each plugin.json names the entry's plugin and a
# version; each .mcp.json runs that plugin's package at exactly that version. A plugin that
# scripts/plugin-sources.json declares authored wraps other packages, so its own version names none
# of them: there, every server in .mcp.json must run a package pinned to an exact version, with npx or
# through the plugin's mcp/start.mjs.
#
# WHAT IT DOES NOT CHECK: that a plugin's files match its public source repository at that version.
# That is the plugin-sources check, when this repository has one. A pass here is not that.
#
# Exit codes: 0 passed; 1 failed; 99 could not enter the repository root.

set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 99

node --input-type=module -e '
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const fail = [];
const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch (e) { fail.push(`${p}: ${e.message}`); return undefined; } };
const market = read(".claude-plugin/marketplace.json");
const sources = read("scripts/plugin-sources.json") ?? {};
const exact = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
for (const entry of market?.plugins ?? []) {
  const dir = entry.source;
  const plugin = read(join(dir, ".claude-plugin/plugin.json"));
  const mcp = existsSync(join(dir, ".mcp.json")) ? read(join(dir, ".mcp.json")) : (fail.push(`${dir}/.mcp.json: missing`), undefined);
  if (!plugin || !mcp) continue;
  if (plugin.name !== entry.name) fail.push(`${dir}: plugin.json name ${plugin.name} is not the marketplace entry ${entry.name}`);
  if (!/^\d+\.\d+\.\d+$/.test(plugin.version ?? "")) fail.push(`${dir}: plugin.json has no x.y.z version`);
  if (Object.hasOwn(sources, entry.name) && sources[entry.name]?.authored === true) {
    const servers = Object.entries(mcp.mcpServers ?? {});
    if (servers.length === 0) fail.push(`${dir}: .mcp.json has no servers`);
    for (const [name, s] of servers) {
      const args = s.args ?? [];
      const launched = s.command === "node" && args[0] === "${CLAUDE_PLUGIN_ROOT}/mcp/start.mjs" && args.length === 2;
      const pkg = launched ? args[1] : s.command === "npx" ? args.find((a) => typeof a === "string" && !a.startsWith("-")) : undefined;
      if (!pkg || !exact.test(pkg)) fail.push(`${dir}: .mcp.json server ${name} does not run a package pinned to an exact version`);
    }
  } else {
    const args = Object.values(mcp.mcpServers ?? {}).flatMap((s) => s.args ?? []);
    if (!args.some((a) => typeof a === "string" && a.endsWith(`@${plugin.version}`))) fail.push(`${dir}: .mcp.json does not run version ${plugin.version}`);
  }
  console.log(`${entry.name} ${plugin.version}: ${dir}`);
}
if (!market?.plugins?.length) fail.push(".claude-plugin/marketplace.json: no plugins");
for (const f of fail) console.error(`preflight: ${f}`);
process.exit(fail.length ? 1 : 0);
'
