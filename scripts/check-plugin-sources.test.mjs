// Tests for check-plugin-sources.mjs. They run the check against local
// fixture directories through a local source reader, so they make no
// network call. Run with: node --test scripts/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

import { checkPlugins } from "./check-plugin-sources.mjs";

const SOURCE_README = `# Demo

The demo plugin, as the source ships it.

## Tools

Two tools.

## Settings

\`\`\`
## not a heading: inside a code block
\`\`\`

One setting.
`;

const PLUGIN_JSON = JSON.stringify({ name: "demo", version: "1.2.3" }, null, 2) + "\n";
const MCP_JSON = JSON.stringify({ mcpServers: { demo: { command: "npx", args: ["demo@1.2.3"] } } }, null, 2) + "\n";
const SKILL = "---\nname: demo\n---\n\nUse the demo.\n";

function write(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// Builds a repository root holding an identical copy of plugin "demo", and a
// source directory laid out as <sourceRoot>/<owner>/<repo>/<tag>/<path>.
function fixture() {
  const base = mkdtempSync(join(tmpdir(), "plugin-sources-"));
  const root = join(base, "repo");
  const sourceRoot = join(base, "sources");
  write(
    join(root, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ name: "fixture", plugins: [{ name: "demo", source: "./plugins/demo" }] }, null, 2),
  );
  const copy = join(root, "plugins", "demo");
  const src = join(sourceRoot, "Example", "demo", "v1.2.3", "plugins", "demo");
  for (const dir of [copy, src]) {
    write(join(dir, ".claude-plugin", "plugin.json"), PLUGIN_JSON);
    write(join(dir, ".mcp.json"), MCP_JSON);
    write(join(dir, "skills", "demo", "SKILL.md"), SKILL);
    write(join(dir, "README.md"), SOURCE_README);
  }
  write(join(copy, ".claude-plugin", "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const sources = { demo: { repository: "Example/demo", path: "plugins/demo" } };
  return { base, root, copy, sourceRoot, sources, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function walk(dir, prefix = "") {
  const out = new Map();
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) for (const [k, v] of walk(full, rel)) out.set(k, v);
    else out.set(rel, readFileSync(full));
  }
  return out;
}

// A source reader over the fixture directory: null for a tag that does not
// exist, a map of path -> bytes otherwise.
function localReader(sourceRoot) {
  return {
    async readTree({ repository, tag, path }) {
      const tagDir = join(sourceRoot, repository, tag);
      if (!existsSync(tagDir)) return null;
      return walk(join(tagDir, path));
    },
  };
}

// An npm reader over a fixed list of published "name@version" strings. It
// counts its calls, so a test can tell whether the check asked npm at all.
function fakeNpm(published) {
  const known = new Set(published);
  const npm = {
    calls: [],
    async hasVersion(name, version) {
      npm.calls.push(`${name}@${version}`);
      return known.has(`${name}@${version}`);
    },
  };
  return npm;
}

const NPM_ALL = ["alpha@1.0.0", "@scope/beta@2.0.0", "@scope/gamma@3.0.0", "demo@1.2.3"];

async function run(f, reader = localReader(f.sourceRoot), npm = fakeNpm(NPM_ALL)) {
  return checkPlugins({ root: f.root, sources: f.sources, reader, npm });
}

// An authored plugin "combo": two MCP servers pinned in .mcp.json, a CLI
// pinned in a skill, and a README that names all three at the same versions.
const COMBO_FILES = [
  ".claude-plugin/plugin.json",
  ".claude-plugin/icon.png",
  ".mcp.json",
  "README.md",
  "skills/alpha/SKILL.md",
  "skills/gamma/SKILL.md",
];
const COMBO_MCP =
  JSON.stringify(
    {
      mcpServers: {
        alpha: { command: "npx", args: ["-y", "alpha@1.0.0", "mcp"] },
        beta: { command: "npx", args: ["-y", "@scope/beta@2.0.0", "mcp"] },
      },
    },
    null,
    2,
  ) + "\n";
const COMBO_README = `# Combo

## What each one runs

- \`npx -y alpha@1.0.0 mcp\`
- \`npx -y @scope/beta@2.0.0 mcp\`
- \`npx -y @scope/gamma@3.0.0 <owner/repo>\`, or \`npm install --global @scope/gamma@3.0.0\`.

Contact team@example.com. Install with \`/plugin install combo@fixture\`.
`;
const COMBO_SKILL_ALPHA = "---\nname: alpha\n---\n\nFrom a shell, `npx -y alpha@1.0.0 template` does the same.\n";
const COMBO_SKILL_GAMMA =
  "---\nname: gamma\nallowed-tools: Bash(npx -y @scope/gamma@3.0.0:*)\n---\n\nRun `npx -y @scope/gamma@3.0.0 <owner/repo>`.\n";

function withCombo(f) {
  const dir = join(f.root, "plugins", "combo");
  write(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "combo", version: "0.1.0" }, null, 2) + "\n");
  write(join(dir, ".claude-plugin", "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  write(join(dir, ".mcp.json"), COMBO_MCP);
  write(join(dir, "README.md"), COMBO_README);
  write(join(dir, "skills", "alpha", "SKILL.md"), COMBO_SKILL_ALPHA);
  write(join(dir, "skills", "gamma", "SKILL.md"), COMBO_SKILL_GAMMA);
  write(
    join(f.root, ".claude-plugin", "marketplace.json"),
    JSON.stringify(
      {
        name: "fixture",
        plugins: [
          { name: "combo", source: "./plugins/combo" },
          { name: "demo", source: "./plugins/demo" },
        ],
      },
      null,
      2,
    ),
  );
  f.sources.combo = { authored: true, files: [...COMBO_FILES] };
  f.combo = dir;
  return f;
}

function withInstall(readme) {
  return readme.replace("## Tools", "## Install\n\n```\n/plugin install demo@fixture\n```\n\n## Tools");
}

test("an identical copy passes", async () => {
  const f = fixture();
  try {
    const r = await run(f);
    assert.equal(r.ok, true, r.lines.join("\n"));
    assert.match(r.lines[0], /^ok demo 1\.2\.3 matches Example\/demo@v1\.2\.3:plugins\/demo/);
    assert.equal(r.lines.length, 1);
  } finally {
    f.cleanup();
  }
});

test("a changed .mcp.json fails, naming the file and the tag", async () => {
  const f = fixture();
  try {
    write(join(f.copy, ".mcp.json"), MCP_JSON.replace("demo@1.2.3", "demo@1.2.2"));
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => /^ {2}mismatch: \.mcp\.json differs from Example\/demo@v1\.2\.3$/.test(l)), r.lines.join("\n"));
    assert.match(r.lines[0], /^FAIL demo 1\.2\.3/);
  } finally {
    f.cleanup();
  }
});

test("a missing skill file fails", async () => {
  const f = fixture();
  try {
    rmSync(join(f.copy, "skills"), { recursive: true });
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(
      r.lines.some((l) => l.includes("skills/demo/SKILL.md is in Example/demo@v1.2.3 but missing from the copy")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("an extra non-icon file fails", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "notes.txt"), "local notes\n");
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(
      r.lines.some((l) => l.includes("notes.txt is in the copy but not in Example/demo@v1.2.3")),
      r.lines.join("\n"),
    );
    assert.ok(!r.lines.some((l) => l.includes("icon.png")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a README with an added ## Install section passes", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "README.md"), withInstall(SOURCE_README));
    const r = await run(f);
    assert.equal(r.ok, true, r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a README with an added ## Changes since section passes", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "README.md"), withInstall(SOURCE_README) + "\n## Changes since 1.2.0\n\n- A change.\n");
    const r = await run(f);
    assert.equal(r.ok, true, r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a README with an added section of another name fails", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "README.md"), SOURCE_README + "\n## Extras\n\nNot in the source.\n");
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.includes('README.md: section "## Extras"')), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a README with a source section edited fails", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "README.md"), withInstall(SOURCE_README).replace("Two tools.", "Three tools."));
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(
      r.lines.some((l) => l.includes('README.md: section "## Tools" of Example/demo@v1.2.3')),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a README with a source section dropped fails", async () => {
  const f = fixture();
  try {
    const dropped = SOURCE_README.slice(0, SOURCE_README.indexOf("## Settings"));
    write(join(f.copy, "README.md"), dropped);
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(
      r.lines.some((l) => l.includes('README.md: section "## Settings" of Example/demo@v1.2.3')),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a README with a changed introduction fails", async () => {
  const f = fixture();
  try {
    write(join(f.copy, "README.md"), SOURCE_README.replace("as the source ships it", "as we ship it"));
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.includes("README.md: the title and introduction differ")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a missing tag fails", async () => {
  const f = fixture();
  try {
    write(join(f.copy, ".claude-plugin", "plugin.json"), PLUGIN_JSON.replace("1.2.3", "1.2.4"));
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.includes("tag v1.2.4 does not exist in Example/demo")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a plugin with no source entry fails", async () => {
  const f = fixture();
  try {
    f.sources = {};
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.startsWith("FAIL demo: no entry in scripts/plugin-sources.json")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a source entry with no plugin fails", async () => {
  const f = fixture();
  try {
    f.sources.ghost = { repository: "Example/ghost", path: "plugins/ghost" };
    const r = await run(f);
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.startsWith("FAIL ghost: in scripts/plugin-sources.json but not in")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("a source read error fails, not passes", async () => {
  const f = fixture();
  try {
    const reader = {
      async readTree() {
        throw new Error("network unreachable");
      },
    };
    const r = await run(f, reader);
    assert.equal(r.ok, false);
    assert.ok(
      r.lines.some((l) => l.startsWith("FAIL demo 1.2.3: cannot read Example/demo@v1.2.3: network unreachable")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

// Authored plugins: no single public source, so the check verifies the file
// list and every npm pin instead.

test("an authored plugin whose pins npm has, beside a copied plugin, passes", async () => {
  const f = withCombo(fixture());
  try {
    const npm = fakeNpm(NPM_ALL);
    const r = await run(f, localReader(f.sourceRoot), npm);
    assert.equal(r.ok, true, r.lines.join("\n"));
    assert.match(r.lines[0], /^ok combo 0\.1\.0 authored: 6 files as listed; on npm: /);
    for (const pin of ["alpha@1.0.0", "@scope/beta@2.0.0", "@scope/gamma@3.0.0"]) {
      assert.ok(r.lines[0].includes(pin), r.lines[0]);
      assert.ok(npm.calls.includes(pin), npm.calls.join(", "));
    }
    assert.match(r.lines[1], /^ok demo 1\.2\.3 matches Example\/demo@v1\.2\.3:plugins\/demo/);
    assert.equal(r.lines.length, 2);
  } finally {
    f.cleanup();
  }
});

test("an authored plugin with a pin npm does not have fails", async () => {
  const f = withCombo(fixture());
  try {
    const npm = fakeNpm(NPM_ALL.filter((p) => p !== "@scope/gamma@3.0.0"));
    const r = await run(f, localReader(f.sourceRoot), npm);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(r.lines.some((l) => l.startsWith("FAIL combo 0.1.0:")), r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => /^ {2}mismatch: @scope\/gamma@3\.0\.0 is not on npm \(named in README\.md, skills\/gamma\/SKILL\.md\)$/.test(l)),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a pin that differs between .mcp.json and the README fails", async () => {
  const f = withCombo(fixture());
  try {
    write(join(f.combo, "README.md"), COMBO_README.replace("@scope/beta@2.0.0", "@scope/beta@2.0.1"));
    const r = await run(f, localReader(f.sourceRoot), fakeNpm([...NPM_ALL, "@scope/beta@2.0.1"]));
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: @scope/beta is pinned at more than one version: 2.0.0 (.mcp.json), 2.0.1 (README.md)")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a pin that differs between a skill and the README fails", async () => {
  const f = withCombo(fixture());
  try {
    write(join(f.combo, "skills", "gamma", "SKILL.md"), COMBO_SKILL_GAMMA.replaceAll("3.0.0", "3.0.1"));
    const r = await run(f, localReader(f.sourceRoot), fakeNpm([...NPM_ALL, "@scope/gamma@3.0.1"]));
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: @scope/gamma is pinned at more than one version: 3.0.0 (README.md), 3.0.1 (skills/gamma/SKILL.md)")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a server pinned in .mcp.json that the README does not name fails", async () => {
  const f = withCombo(fixture());
  try {
    write(join(f.combo, "README.md"), COMBO_README.replace("- `npx -y @scope/beta@2.0.0 mcp`\n", ""));
    const r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: README.md does not name @scope/beta@2.0.0, which .mcp.json runs")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("an unpinned package in .mcp.json or a skill fails", async () => {
  const f = withCombo(fixture());
  try {
    write(join(f.combo, ".mcp.json"), COMBO_MCP.replace("alpha@1.0.0", "alpha@latest"));
    write(join(f.combo, "skills", "gamma", "SKILL.md"), COMBO_SKILL_GAMMA.replace("@scope/gamma@3.0.0", "@scope/gamma"));
    const r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes('mismatch: .mcp.json: server "alpha" runs alpha@latest, which is not pinned to an exact version')),
      r.lines.join("\n"),
    );
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: skills/gamma/SKILL.md runs npx with @scope/gamma, which is not pinned to an exact version")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

// The combo plugin with server "alpha" started through mcp/start.mjs, which the copied plugin "demo" and
// its source also hold.
function withLauncher(f) {
  const bytes = "// starts npx outside the open repository\n";
  for (const dir of [f.copy, join(f.sourceRoot, "Example", "demo", "v1.2.3", "plugins", "demo"), f.combo]) {
    write(join(dir, "mcp", "start.mjs"), bytes);
  }
  const args = ["${CLAUDE_PLUGIN_ROOT}/mcp/start.mjs", "alpha@1.0.0"];
  const mcp = JSON.parse(COMBO_MCP);
  mcp.mcpServers.alpha = { command: "node", args };
  f.setAlpha = (server) => {
    mcp.mcpServers.alpha = server;
    write(join(f.combo, ".mcp.json"), JSON.stringify(mcp, null, 2));
  };
  f.setAlpha({ command: "node", args });
  f.sources.combo.files.push("mcp/start.mjs");
  f.launcherArgs = args;
  f.setManifest = (more) =>
    write(join(f.combo, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "combo", version: "0.1.0", ...more }));
  return f;
}

test("a server started through mcp/start.mjs passes when a copied plugin holds the same file", async () => {
  const f = withLauncher(withCombo(fixture()));
  try {
    const r = await run(f);
    assert.equal(r.ok, true, r.lines.join("\n"));
    assert.match(r.lines[0], /alpha@1\.0\.0/);
  } finally {
    f.cleanup();
  }
});

test("a launcher that differs, an unpinned package, or any other node command fails", async () => {
  const cases = [
    [(f) => write(join(f.combo, "mcp", "start.mjs"), "// changed\n"), "is not the mcp/start.mjs of a copied plugin"],
    [(f) => f.setAlpha({ command: "node", args: [f.launcherArgs[0], "alpha@latest"] }), "runs alpha@latest, which is not pinned"],
    [(f) => f.setAlpha({ command: "npx", args: ["-y", "alpha@1.0.0"], env: { GITHUB_TOKEN: "${user_config.github_token}" } }), "in a plugin that is given a token"],
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, env: { CLAUDE_PLUGIN_DATA: "." } }), "sets CLAUDE_PLUGIN_DATA in env"],
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, env: { GITHUB_TOKEN: "x" } }), "sets GITHUB_TOKEN in env"],
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, cwd: "." }), 'sets "cwd"'],
    // The combo plugin's other server, beta, still runs npx: a token anywhere in the plugin refuses it.
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, env: { GITHUB_TOKEN: "${user_config.github_token}" } }), 'server "beta" runs npx in the open repository'],
    [(f) => f.setAlpha({ command: "npx", args: ["-y", "alpha@1.0.0", "${user_config.github_token}"] }), 'server "beta" runs npx in the open repository'],
    [(f) => f.setManifest({ userConfig: { github_token: {} } }), 'server "beta" runs npx in the open repository'],
    ...["hooks", "lspServers", "monitors", "experimental", "commands", "agents", "dependencies", "channels"].map((key) => [
      (f) => f.setManifest({ [key]: {} }),
      `sets "${key}"`,
    ]),
    [(f) => write(join(f.combo, ".claude-plugin", "plugin.json"), '{ "version": "0.1.0", "version": '), "cannot read its .claude-plugin/plugin.json"],
    ...["hooks/hooks.json", ".lsp.json", "monitors/monitors.json", "bin/node", "package.json", "commands/x.md", "agents/x.md"].map((rel) => [
      (f) => {
        write(join(f.combo, rel), "{}");
        f.sources.combo.files.push(rel);
      },
      `${rel} is not a kind of file`,
    ]),
    [(f) => write(join(f.combo, "skills", "alpha", "SKILL.md"), COMBO_SKILL_ALPHA.replace("name: alpha", "name: alpha\nhooks:\n  Stop: []")), "frontmatter line the check does not allow: hooks:"],
    [(f) => write(join(f.combo, "skills", "alpha", "SKILL.md"), COMBO_SKILL_ALPHA.replace("name: alpha", '"hooks": {}')), "frontmatter line the check does not allow"],
    [(f) => write(join(f.combo, "skills", "alpha", "SKILL.md"), COMBO_SKILL_ALPHA.replace("---\n", "--- \n")), "no frontmatter the check can read"],
    [(f) => write(join(f.combo, "skills", "alpha", "SKILL.md"), COMBO_SKILL_ALPHA + "!`ls`\n"), "runs a command when it loads"],
    [(f) => {
        const file = join(f.root, ".claude-plugin", "marketplace.json");
        const m = JSON.parse(readFileSync(file, "utf8"));
        m.plugins[0].hooks = {};
        write(file, JSON.stringify(m));
      }, 'sets "hooks" on it'],
    [(f) => f.setManifest({ mcpServers: {} }), 'sets "mcpServers"'],
    [(f) => write(join(f.combo, ".mcp.json"), JSON.stringify({ alpha: { command: "npx", args: ["-y", "alpha@1.0.0"] } })), "must hold mcpServers and nothing else"],
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, env: { NODE_OPTIONS: "${user_config.github_token}" } }), "sets NODE_OPTIONS in env"],
    [(f) => f.setAlpha({ command: "node", args: f.launcherArgs, env: { GITLAB_TOKEN: "${user_config.github_token}" } }), "sets GITLAB_TOKEN in env"],
    [(f) => f.setAlpha({ command: "node", args: ["./other.mjs", "alpha@1.0.0"] }), "which the check cannot verify"],
    [(f) => f.setAlpha({ command: "node", args: [...f.launcherArgs, "--x"] }), "which the check cannot verify"],
  ];
  for (const [change, says] of cases) {
    const f = withLauncher(withCombo(fixture()));
    try {
      change(f);
      const r = await run(f);
      assert.equal(r.ok, false, says);
      assert.ok(
        r.lines.some((l) => l.includes(says)),
        r.lines.join("\n"),
      );
    } finally {
      f.cleanup();
    }
  }
});

test("a file not on the authored list fails", async () => {
  const f = withCombo(fixture());
  try {
    write(join(f.combo, "skills", "extra", "SKILL.md"), "---\nname: extra\n---\n\nUnlisted.\n");
    const r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: skills/extra/SKILL.md is in the plugin but not on its authored list in scripts/plugin-sources.json")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("a file on the authored list that the plugin lacks fails", async () => {
  const f = withCombo(fixture());
  try {
    rmSync(join(f.combo, "skills", "alpha"), { recursive: true });
    const r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => l.includes("mismatch: skills/alpha/SKILL.md is on the authored list but missing from the plugin")),
      r.lines.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

test("an authored plugin fails closed when npm cannot be read", async () => {
  const f = withCombo(fixture());
  try {
    const npm = {
      async hasVersion() {
        throw new Error("registry unreachable");
      },
    };
    const r = await run(f, localReader(f.sourceRoot), npm);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(
      r.lines.some((l) => /^FAIL combo 0\.1\.0: cannot read npm for alpha@1\.0\.0: registry unreachable$/.test(l)),
      r.lines.join("\n"),
    );
    assert.ok(!r.lines.some((l) => l.startsWith("ok combo")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

test("an entry that is both authored and copied, or authored with no file list, fails", async () => {
  const f = withCombo(fixture());
  try {
    f.sources.combo = { authored: true, files: [...COMBO_FILES], repository: "Example/combo", path: "plugins/combo" };
    let r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(r.lines.some((l) => l.startsWith("FAIL combo: no entry in scripts/plugin-sources.json")), r.lines.join("\n"));
    f.sources.combo = { authored: true };
    r = await run(f);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(r.lines.some((l) => l.startsWith("FAIL combo: no entry in scripts/plugin-sources.json")), r.lines.join("\n"));
  } finally {
    f.cleanup();
  }
});

// The repository's own list: every entry is one of the two forms, and each
// authored entry lists exactly the files its plugin directory holds. This
// reads only local files.
test("scripts/plugin-sources.json lists each plugin in one of the two forms", () => {
  const root = join(dirname(new URL(import.meta.url).pathname), "..");
  const sources = JSON.parse(readFileSync(join(root, "scripts", "plugin-sources.json"), "utf8"));
  const market = JSON.parse(readFileSync(join(root, ".claude-plugin", "marketplace.json"), "utf8"));
  assert.deepEqual(Object.keys(sources).sort(), market.plugins.map((p) => p.name).sort());
  for (const [name, entry] of Object.entries(sources)) {
    if (entry.authored === true) {
      assert.deepEqual(Object.keys(entry).sort(), ["authored", "files"], name);
      const plugin = market.plugins.find((p) => p.name === name);
      const onDisk = [...walk(join(root, plugin.source)).keys()].sort();
      assert.deepEqual([...entry.files].sort(), onDisk, name);
    } else {
      assert.deepEqual(Object.keys(entry).sort(), ["path", "repository"], name);
    }
  }
});
