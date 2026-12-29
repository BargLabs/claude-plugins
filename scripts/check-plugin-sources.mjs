#!/usr/bin/env node
// Checks each plugin in .claude-plugin/marketplace.json against its entry in
// scripts/plugin-sources.json. An entry takes one of two forms:
//
//   { "repository": "<owner/repo>", "path": "<dir>" }: the plugin is a copy
//     of that directory of a public repository (a copied plugin);
//   { "authored": true, "files": [...] }: the plugin is written in this
//     repository and has no single public source (an authored plugin).
//
// For a copied plugin:
//   - the version comes from the copy's .claude-plugin/plugin.json;
//   - the source tree is read at tag v<version> of the repository named in
//     scripts/plugin-sources.json (GitHub's public API; GITHUB_TOKEN is sent
//     when set, for rate limits only). A missing tag fails;
//   - every file under the source path must be in the copy byte for byte,
//     except README.md, which follows the README rule below;
//   - a file the copy has and the source lacks fails, except
//     .claude-plugin/icon.png.
//
// README rule: the title and introduction (everything before the first
// "## " heading) are identical, and every "## " section of the source is in
// the copy, byte-identical and in the same order. The copy may add sections
// headed "## Install" or starting "## Changes". Blank lines at the end of a
// section are the separator between sections and are not compared.
//
// For an authored plugin:
//   - its directory holds exactly the files listed, no more and no fewer,
//     and only files of a kind this check reads (AUTHORED_FILE);
//   - its plugin.json, its marketplace entry and its skills' frontmatter set
//     only keys this check knows, so none can start code it has not seen;
//   - every server in its .mcp.json runs a package pinned to an exact
//     version (name@x.y.z), with npx or through mcp/start.mjs, which must be
//     byte for byte the mcp/start.mjs of a copied plugin here (that one is
//     held to its public source above); in a plugin that is given a token, only
//     mcp/start.mjs; and every "npx -y", "npx --yes", "npx
//     --package=" or "npx @scope/..." command in its text files does too;
//   - every package pinned anywhere in its .md and .json files (name@x.y.z)
//     is pinned at one version only, across .mcp.json, the README, the
//     skills and plugin.json;
//   - its README names each package .mcp.json runs, at that version;
//   - npm has every pinned package at its exact version: the registry's
//     record for the package lists the version, which is what
//     `npm view <pkg>@<v> version` reads. A pin npm does not have fails, and
//     an unread registry fails closed.
//
// It prints one line per plugin and one line per mismatch, and exits
// non-zero on any mismatch or when it cannot read a source or npm: an
// unread source is not a pass. Node built-ins only.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SOURCES_FILE = "scripts/plugin-sources.json";
const MARKETPLACE_FILE = ".claude-plugin/marketplace.json";
// The launcher a server that is given a token is started with, outside the
// open repository: `node ${CLAUDE_PLUGIN_ROOT}/mcp/start.mjs <name@x.y.z>`.
const LAUNCHER = "mcp/start.mjs";
const LAUNCHER_ARG = `\${CLAUDE_PLUGIN_ROOT}/${LAUNCHER}`;
// What an authored server may set. An env key such as NODE_OPTIONS or CLAUDE_PLUGIN_DATA, or a cwd, could
// put npx back in the open repository or load other code.
const SERVER_KEYS = new Set(["command", "args", "env"]);
const TOKEN_VALUES = new Map([
  ["GITHUB_TOKEN", "${user_config.github_token}"],
  ["GITLAB_TOKEN", "${user_config.gitlab_token}"],
]);
// Claude Code loads code from many places in a plugin, and more over time. So the check names what an
// authored plugin may have, not what it may not.
const AUTHORED_FILE = /^(?:\.claude-plugin\/(?:plugin\.json|icon\.png)|\.mcp\.json|mcp\/start\.mjs|README\.md|skills\/[a-z0-9-]+\/SKILL\.md)$/;
const MANIFEST_KEYS = new Set([
  "name", "displayName", "version", "description", "author", "homepage", "repository", "license", "keywords",
  "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl", "userConfig",
]);
const ENTRY_KEYS = new Set(["name", "source", "description", "category"]);
const SKILL_KEY = /^(?:name|description|allowed-tools):/;
const COPY_ONLY_ALLOWED = new Set([".claude-plugin/icon.png"]);
const README = "README.md";

function isAllowedAddedSection(heading) {
  return heading === "## Install" || heading.startsWith("## Changes");
}

function walk(dir, prefix = "") {
  const out = new Map();
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) {
      for (const [k, v] of walk(full, rel)) out.set(k, v);
    } else {
      out.set(rel, readFileSync(full));
    }
  }
  return out;
}

// Splits a README into its introduction (everything before the first "## "
// heading) and its "## " sections. A "## " line inside a fenced code block
// is not a heading.
export function splitReadme(text) {
  const lines = text.split(/(?<=\n)/);
  let intro = "";
  const sections = [];
  let fence = null;
  for (const line of lines) {
    const bare = line.replace(/\r?\n$/, "");
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(bare);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1];
      else if (fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
    }
    if (fence === null && !fenceMatch && bare.startsWith("## ")) {
      sections.push({ heading: bare.trimEnd(), text: line });
    } else if (sections.length === 0) {
      intro += line;
    } else {
      sections[sections.length - 1].text += line;
    }
  }
  const trim = (s) => s.replace(/(\r?\n)+$/, "");
  return { intro: trim(intro), sections: sections.map((s) => ({ heading: s.heading, text: trim(s.text) })) };
}

export function compareReadme(copyText, sourceText, where) {
  const problems = [];
  const copy = splitReadme(copyText);
  const source = splitReadme(sourceText);
  if (copy.intro !== source.intro) {
    problems.push(`${README}: the title and introduction differ from ${where}`);
  }
  let i = 0;
  for (const section of copy.sections) {
    let j = -1;
    for (let k = i; k < source.sections.length; k++) {
      if (source.sections[k].heading === section.heading) {
        j = k;
        break;
      }
    }
    if (j >= 0) {
      for (let k = i; k < j; k++) {
        problems.push(`${README}: section "${source.sections[k].heading}" of ${where} is missing from the copy, or out of order`);
      }
      if (source.sections[j].text !== section.text) {
        problems.push(`${README}: section "${section.heading}" of ${where} differs in the copy`);
      }
      i = j + 1;
    } else if (isAllowedAddedSection(section.heading)) {
      continue;
    } else if (source.sections.some((s) => s.heading === section.heading)) {
      problems.push(`${README}: section "${section.heading}" appears in the copy out of order or twice, against ${where}`);
    } else {
      problems.push(
        `${README}: section "${section.heading}" is not in ${where} and is not an allowed addition ("## Install", "## Changes...")`,
      );
    }
  }
  for (let k = i; k < source.sections.length; k++) {
    problems.push(`${README}: section "${source.sections[k].heading}" of ${where} is missing from the copy, or out of order`);
  }
  return problems;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function isStringArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v !== "");
}

// The form of a plugin-sources entry: "copied", "authored", or null when it
// is neither or mixes the two.
export function entryForm(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const keys = Object.keys(entry).sort().join(",");
  if (keys === "path,repository" && typeof entry.repository === "string" && typeof entry.path === "string") return "copied";
  if (keys === "authored,files" && entry.authored === true && isStringArray(entry.files)) return "authored";
  return null;
}

const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;
const PACKAGE = String.raw`(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*`;
const EXACT_SPEC = new RegExp(`^(${PACKAGE})@(${SEMVER})$`);
// A package pinned in prose or JSON: name@x.y.z, not preceded by a character
// that would make it part of a longer path, address or name.
const PIN_IN_TEXT = new RegExp(`(?<![\\w./@-])(${PACKAGE})@(${SEMVER})(?![\\w-])`, "g");
// An npx command whose package the check can tell: after "-y", "--yes" or
// "--package=", or a scoped name straight after npx. The spec ends at
// whitespace, a quote, a bracket or a colon (as in a skill's
// "Bash(npx -y pkg@1.2.3:*)" permission).
const NPX_IN_TEXT = /\bnpx\s+(?:(?:-y|--yes)\s+(?:--package=)?|--package=|(?=@))([^\s`'"():]+)/g;

function isTextFile(rel) {
  return rel.endsWith(".md") || rel.endsWith(".json");
}

// The package an npx server in .mcp.json runs: the --package= value, or the
// first argument that is not a flag.
function npxPackageArg(args) {
  for (const arg of args) {
    if (typeof arg !== "string") continue;
    if (arg.startsWith("--package=")) return arg.slice("--package=".length);
    if (arg.startsWith("-")) continue;
    return arg;
  }
  return undefined;
}

// A skill's frontmatter can hold hooks, and "!`...`" in its text runs a command when the skill loads.
function checkSkill(rel, text) {
  const problems = [];
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (front === null) problems.push(`${rel} has no frontmatter the check can read`);
  for (const line of front?.[1].split("\n") ?? []) {
    if (!SKILL_KEY.test(line) && !/^\s+[^\s]/.test(line)) {
      problems.push(`${rel} has a frontmatter line the check does not allow: ${line.slice(0, 40)}`);
    }
  }
  if (/(?:^|\s)!`|^\s*```!/m.test(text)) problems.push(`${rel} runs a command when it loads`);
  return problems;
}

// Checks an authored plugin's files and pins. Returns { problems, unread,
// pins }: `unread` holds the npm reads that failed, which fail the plugin
// closed.
async function checkAuthored({ copyFiles, files, npm, launchers }) {
  const problems = [];
  const listed = new Set(files);
  for (const rel of files) {
    if (!copyFiles.has(rel)) problems.push(`${rel} is on the authored list but missing from the plugin`);
  }
  for (const rel of copyFiles.keys()) {
    if (!listed.has(rel)) problems.push(`${rel} is in the plugin but not on its authored list in ${SOURCES_FILE}`);
    if (!AUTHORED_FILE.test(rel)) problems.push(`${rel} is not a kind of file an authored plugin may have`);
    if (rel.endsWith("/SKILL.md")) problems.push(...checkSkill(rel, copyFiles.get(rel).toString("utf8")));
  }

  // name -> Map(version -> [files]), in the order the files are walked.
  const pins = new Map();
  const addPin = (name, version, rel) => {
    if (!pins.has(name)) pins.set(name, new Map());
    const versions = pins.get(name);
    if (!versions.has(version)) versions.set(version, []);
    const where = versions.get(version);
    if (!where.includes(rel)) where.push(rel);
  };

  // The plugin's own manifest: whether it asks the person for a value, and nothing that starts code.
  let givenToken = true;
  try {
    const manifest = JSON.parse(copyFiles.get(".claude-plugin/plugin.json")?.toString("utf8"));
    givenToken = Object.keys(manifest.userConfig ?? {}).length > 0;
    for (const key of Object.keys(manifest)) {
      if (!MANIFEST_KEYS.has(key)) problems.push(`.claude-plugin/plugin.json sets "${key}", which the check does not allow`);
    }
  } catch (err) {
    problems.push(`.claude-plugin/plugin.json does not parse: ${err.message}`);
  }

  const mcpRuns = [];
  for (const [rel, bytes] of copyFiles) {
    if (!isTextFile(rel)) continue;
    const text = bytes.toString("utf8");
    for (const m of text.matchAll(PIN_IN_TEXT)) addPin(m[1], m[2], rel);
    for (const m of text.matchAll(NPX_IN_TEXT)) {
      if (!EXACT_SPEC.test(m[1])) problems.push(`${rel} runs npx with ${m[1]}, which is not pinned to an exact version`);
    }
    if (rel === ".mcp.json") {
      let mcp;
      try {
        mcp = JSON.parse(text);
      } catch (err) {
        problems.push(`.mcp.json does not parse: ${err.message}`);
        continue;
      }
      if (mcp === null || typeof mcp !== "object" || Object.keys(mcp).join() !== "mcpServers") {
        problems.push(".mcp.json must hold mcpServers and nothing else");
        continue;
      }
      for (const [server, def] of Object.entries(mcp.mcpServers ?? {})) {
        const args = Array.isArray(def?.args) ? def.args : [];
        const launched = def?.command === "node" && args.length === 2 && args[0] === LAUNCHER_ARG;
        if (launched && !launchers.some((l) => copyFiles.get(LAUNCHER)?.equals(l))) {
          problems.push(`${LAUNCHER} is not the ${LAUNCHER} of a copied plugin here, byte for byte`);
        }
        if (def?.command !== "npx" && !launched) {
          problems.push(`.mcp.json: server "${server}" runs ${JSON.stringify(def?.command)}, neither npx nor ${LAUNCHER}, which the check cannot verify`);
          continue;
        }
        for (const key of Object.keys(def)) {
          if (!SERVER_KEYS.has(key)) problems.push(`.mcp.json: server "${server}" sets "${key}", which the check does not allow`);
        }
        for (const [key, value] of Object.entries(def.env ?? {})) {
          if (TOKEN_VALUES.get(key) !== value) {
            problems.push(`.mcp.json: server "${server}" sets ${key} in env: only a token the person enters is allowed`);
          }
        }
        if (def.command === "npx" && (givenToken || JSON.stringify(mcp).includes("${user_config."))) {
          problems.push(`.mcp.json: server "${server}" runs npx in the open repository, in a plugin that is given a token: start it through ${LAUNCHER}`);
        }
        const spec = launched ? args[1] : npxPackageArg(args);
        const m = spec === undefined ? null : EXACT_SPEC.exec(spec);
        if (!m) {
          problems.push(`.mcp.json: server "${server}" runs ${spec ?? "no package"}, which is not pinned to an exact version`);
          continue;
        }
        mcpRuns.push({ name: m[1], version: m[2] });
      }
    }
  }

  for (const [name, versions] of pins) {
    if (versions.size > 1) {
      const list = [...versions].map(([v, where]) => `${v} (${where.join(", ")})`).join(", ");
      problems.push(`${name} is pinned at more than one version: ${list}`);
    }
  }
  for (const { name, version } of mcpRuns) {
    if (!pins.get(name)?.get(version)?.includes(README)) {
      problems.push(`${README} does not name ${name}@${version}, which .mcp.json runs`);
    }
  }

  const unread = [];
  const onNpm = [];
  for (const [name, versions] of pins) {
    for (const [version, where] of versions) {
      let found;
      try {
        if (!npm || typeof npm.hasVersion !== "function") throw new Error("no npm reader");
        found = await npm.hasVersion(name, version);
      } catch (err) {
        unread.push(`cannot read npm for ${name}@${version}: ${err.message}`);
        continue;
      }
      if (found === true) onNpm.push(`${name}@${version}`);
      else problems.push(`${name}@${version} is not on npm (named in ${where.join(", ")})`);
    }
  }
  return { problems, unread, onNpm };
}

// Checks every plugin. `reader.readTree({ repository, tag, path })` returns
// a Map of path (relative to `path`, "/"-separated) to Buffer, or null when
// the tag does not exist; it throws when it cannot read the source.
// `npm.hasVersion(name, version)` returns true when npm has the package at
// that exact version and false when it does not; it throws when it cannot
// read the registry.
export async function checkPlugins({ root, sources, reader, npm }) {
  const lines = [];
  let ok = true;
  const fail = (line) => {
    ok = false;
    lines.push(line);
  };

  let marketplace;
  try {
    marketplace = readJson(join(root, MARKETPLACE_FILE));
  } catch (err) {
    fail(`FAIL: cannot read ${MARKETPLACE_FILE}: ${err.message}`);
    return { ok, lines };
  }
  const plugins = Array.isArray(marketplace.plugins) ? marketplace.plugins : [];
  if (plugins.length === 0) fail(`FAIL: ${MARKETPLACE_FILE} lists no plugins`);
  const names = new Set(plugins.map((p) => p.name));

  const launchers = plugins
    .filter((p) => typeof p.source === "string" && entryForm(Object.hasOwn(sources, p.name) ? sources[p.name] : undefined) === "copied")
    .map((p) => join(resolve(root, p.source), LAUNCHER))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file));

  for (const plugin of plugins) {
    const name = plugin.name;
    const entry = Object.hasOwn(sources, name) ? sources[name] : undefined;
    const form = entryForm(entry);
    if (form === null) {
      fail(
        `FAIL ${name}: no entry in ${SOURCES_FILE} naming its source repository and path, or declaring it authored with its files`,
      );
      continue;
    }
    if (typeof plugin.source !== "string") {
      fail(`FAIL ${name}: ${MARKETPLACE_FILE} gives no local source path for it`);
      continue;
    }
    const extra = Object.keys(plugin).filter((key) => !ENTRY_KEYS.has(key));
    if (extra.length > 0) {
      fail(`FAIL ${name}: ${MARKETPLACE_FILE} sets ${extra.map((k) => `"${k}"`).join(", ")} on it, which the check does not allow`);
      continue;
    }
    const copyDir = resolve(root, plugin.source);
    let version;
    try {
      version = readJson(join(copyDir, ".claude-plugin", "plugin.json")).version;
    } catch (err) {
      fail(`FAIL ${name}: cannot read its .claude-plugin/plugin.json: ${err.message}`);
      continue;
    }
    if (typeof version !== "string" || version === "") {
      fail(`FAIL ${name}: its .claude-plugin/plugin.json names no version`);
      continue;
    }

    if (form === "authored") {
      const { problems, unread, onNpm } = await checkAuthored({ copyFiles: walk(copyDir), files: entry.files, npm, launchers });
      for (const u of unread) fail(`FAIL ${name} ${version}: ${u}`);
      if (problems.length > 0) {
        fail(`FAIL ${name} ${version}: ${problems.length} mismatch(es) in the authored plugin ${plugin.source}`);
        for (const p of problems) lines.push(`  mismatch: ${p}`);
      } else if (unread.length === 0) {
        lines.push(
          `ok ${name} ${version} authored: ${entry.files.length} files as listed; on npm: ${onNpm.length ? onNpm.join(", ") : "no pins"}`,
        );
      }
      continue;
    }

    const tag = `v${version}`;
    const where = `${entry.repository}@${tag}`;

    let sourceFiles;
    try {
      sourceFiles = await reader.readTree({ repository: entry.repository, tag, path: entry.path });
    } catch (err) {
      fail(`FAIL ${name} ${version}: cannot read ${where}: ${err.message}`);
      continue;
    }
    if (sourceFiles === null) {
      fail(`FAIL ${name} ${version}: tag ${tag} does not exist in ${entry.repository}`);
      continue;
    }
    if (sourceFiles.size === 0) {
      fail(`FAIL ${name} ${version}: ${where} has no files under ${entry.path}`);
      continue;
    }
    if (!existsSync(copyDir)) {
      fail(`FAIL ${name} ${version}: the copy ${plugin.source} does not exist`);
      continue;
    }
    const copyFiles = walk(copyDir);

    const problems = [];
    for (const [rel, bytes] of sourceFiles) {
      const copyBytes = copyFiles.get(rel);
      if (copyBytes === undefined) {
        problems.push(`${rel} is in ${where} but missing from the copy`);
      } else if (rel === README) {
        problems.push(...compareReadme(copyBytes.toString("utf8"), bytes.toString("utf8"), where));
      } else if (!copyBytes.equals(bytes)) {
        problems.push(`${rel} differs from ${where}`);
      }
    }
    for (const rel of copyFiles.keys()) {
      if (!sourceFiles.has(rel) && !COPY_ONLY_ALLOWED.has(rel)) {
        problems.push(`${rel} is in the copy but not in ${where}`);
      }
    }

    if (problems.length === 0) {
      lines.push(`ok ${name} ${version} matches ${where}:${entry.path} (${sourceFiles.size} files compared)`);
    } else {
      fail(`FAIL ${name} ${version}: ${problems.length} mismatch(es) against ${where}:${entry.path}`);
      for (const p of problems) lines.push(`  mismatch: ${p}`);
    }
  }

  for (const name of Object.keys(sources)) {
    if (!names.has(name)) fail(`FAIL ${name}: in ${SOURCES_FILE} but not in ${MARKETPLACE_FILE}`);
  }
  return { ok, lines };
}

// Reads a source tree at a tag from GitHub's REST API.
export function githubReader({ token = process.env.GITHUB_TOKEN, apiBase = "https://api.github.com" } = {}) {
  async function get(url) {
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "barglabs-claude-plugins-source-check",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${apiBase}${url}`, { headers, signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200).replace(/\s+/g, " ");
      throw new Error(`GET ${url} answered ${res.status}: ${body}`);
    }
    return res.json();
  }
  async function must(url) {
    const data = await get(url);
    if (data === null) throw new Error(`GET ${url} answered 404`);
    return data;
  }

  return {
    async readTree({ repository, tag, path }) {
      const repo = await get(`/repos/${repository}`);
      if (repo === null) throw new Error(`repository ${repository} not found`);
      const ref = await get(`/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`);
      if (ref === null || Array.isArray(ref)) return null;
      let object = ref.object;
      for (let depth = 0; object.type === "tag"; depth++) {
        if (depth > 5) throw new Error(`tag ${tag} nests too deeply`);
        object = (await must(`/repos/${repository}/git/tags/${object.sha}`)).object;
      }
      if (object.type !== "commit") throw new Error(`tag ${tag} points at a ${object.type}, not a commit`);
      const commit = await must(`/repos/${repository}/git/commits/${object.sha}`);
      const tree = await must(`/repos/${repository}/git/trees/${commit.tree.sha}?recursive=1`);
      if (tree.truncated) throw new Error(`the tree at ${tag} is too large to read in one call`);
      const prefix = `${path.replace(/\/+$/, "")}/`;
      const files = new Map();
      for (const item of tree.tree) {
        if (!item.path.startsWith(prefix)) continue;
        if (item.type === "tree") continue;
        if (item.type !== "blob") throw new Error(`${item.path} at ${tag} is a ${item.type}, which the check cannot compare`);
        const blob = await must(`/repos/${repository}/git/blobs/${item.sha}`);
        if (blob.encoding !== "base64") throw new Error(`${item.path} at ${tag} came back as ${blob.encoding}`);
        const bytes = Buffer.from(blob.content, "base64");
        if (bytes.length !== blob.size) throw new Error(`${item.path} at ${tag} came back short`);
        files.set(item.path.slice(prefix.length), bytes);
      }
      return files;
    },
  };
}

// Reads whether npm has a package at an exact version, from the registry's
// record for the package (the record `npm view <pkg>@<v> version` reads). A
// 404 is a package npm does not have; any other failure throws.
export function npmReader({ registry = "https://registry.npmjs.org" } = {}) {
  const records = new Map();
  async function record(name) {
    if (!records.has(name)) {
      records.set(
        name,
        (async () => {
          const url = `${registry}/${name.replace("/", "%2F")}`;
          const res = await fetch(url, {
            headers: { Accept: "application/vnd.npm.install-v1+json", "User-Agent": "barglabs-claude-plugins-source-check" },
            signal: AbortSignal.timeout(30_000),
          });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`GET ${url} answered ${res.status}`);
          const doc = await res.json();
          if (!doc || typeof doc.versions !== "object" || doc.versions === null) {
            throw new Error(`GET ${url} answered with no versions`);
          }
          return doc;
        })(),
      );
    }
    return records.get(name);
  }
  return {
    async hasVersion(name, version) {
      const doc = await record(name);
      return doc !== null && Object.hasOwn(doc.versions, version);
    },
  };
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const sources = readJson(join(root, SOURCES_FILE));
  const { ok, lines } = await checkPlugins({ root, sources, reader: githubReader(), npm: npmReader() });
  for (const line of lines) console.log(line);
  process.exitCode = ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.log(`FAIL: ${err.message}`);
    process.exitCode = 1;
  });
}
