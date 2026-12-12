import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
const archive = fileURLToPath(new URL(`dist/${manifest.id}-${manifest.version}.zip`, root));
const fromZip = file => execFileSync("unzip", ["-p", archive, `${manifest.id}/${file}`], { maxBuffer: 16 * 1024 * 1024 });
const main = fromZip("main.js").toString("utf8");
const require = createRequire(import.meta.url);

for (const streaming of [true, false]) test(`offline WASM: ${streaming ? "streaming" : "fallback"}`, async () => {
  const wasm = await readFile(new URL("node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm", root));
  const views = new Map();
  let binaryReads = 0;
  const noop = () => {};
  class Component {}
  class Plugin extends Component {
    manifest = { ...manifest, dir: `.obsidian/plugins/${manifest.id}` };
    app = {
      vault: {
        adapter: { readBinary: async () => {
          binaryReads++;
        } },
        on: noop,
      },
      workspace: { on: noop, onLayoutReady: noop },
    };
    loadData = async () => ({ modules: { habits: { enabled: false } } });
    register = noop;
    registerEvent = noop;
    registerDomEvent = noop;
    registerMarkdownCodeBlockProcessor = noop;
    addCommand = noop;
    addRibbonIcon = noop;
    addSettingTab = noop;
    registerView = (id, create) => views.set(id, create);
  }
  const obsidian = {
    Plugin, Component, ItemView: Component, EditableFileView: Component, MarkdownRenderChild: Component,
    Modal: Component, PluginSettingTab: Component, SuggestModal: Component, FuzzySuggestModal: Component,
    getLanguage: () => "en", addIcon: noop,
  };
  const module = { exports: {} };
  let compiles = 0;
  let decoded = false;
  const runtime = Object.create(WebAssembly);
  runtime.instantiateStreaming = async (response, imports) => {
    assert.ok(streaming);
    if (++compiles === 1) throw Error("interrupted");
    assert.ok(wasm.equals(Buffer.from(await response.clone().arrayBuffer())));
    return WebAssembly.instantiateStreaming(response, imports);
  };
  runtime.instantiate = (bytes, imports) => {
    assert.ok(!streaming);
    compiles++;
    assert.ok(wasm.equals(Buffer.from(bytes)));
    return WebAssembly.instantiate(bytes, imports);
  };
  runInNewContext(main, {
    module,
    require: id => {
      if (id === "obsidian") return obsidian;
      if (id === "@codemirror/state" || id === "@codemirror/view") return require(id);
      assert.fail(`Unexpected runtime import: ${id}`);
    },
    window: {}, document: {}, setTimeout: noop, clearTimeout: noop, TextDecoder, TextEncoder, console,
    WebAssembly: runtime, Blob, Response, DecompressionStream: streaming ? DecompressionStream : undefined,
    fetch: () => { binaryReads++; assert.fail("Unexpected fetch"); },
    atob: encoded => { decoded = true; return atob(encoded); },
  }, { filename: "main.js" });
  const plugin = new module.exports.default();
  await plugin.onload();
  const { plugin: finance } = views.get("personal-tools-dashboard")({});
  assert.equal(decoded, false);
  assert.equal(compiles, 0);
  if (streaming) await assert.rejects(finance.engine(), /interrupted/);
  const request = finance.engine();
  assert.equal(finance.engine(), request);
  const engine = await request;
  const rootBook = "2025-01-01 open Assets:Cash USD\n";
  assert.deepEqual(Array.from(engine.accountDescriptions(rootBook).keys()), ["Assets:Cash"]);
  assert.equal(binaryReads, 0, "WASM must be embedded");
  assert.equal(compiles, streaming ? 2 : 1);
});

test("release ZIP contains only BRAT files with embedded licenses", async () => {
  const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(entries.sort(), [
    "main.js", "manifest.json", "styles.css",
  ].map(file => `${manifest.id}/${file}`).sort());
  // Reconstitute the comment text to check the entire attribution, not just package names.
  const commentText = main.split(/\r?\n/).filter(line => line.startsWith("// ")).map(line => line.slice(3)).join("\n");
  for (const file of ["LICENSE", "node_modules/@rustledger/wasm/LICENSE", "node_modules/fflate/LICENSE", "src/modules/habits/LICENSE", "node_modules/@codemirror/commands/LICENSE"]) {
    assert.ok(commentText.includes((await readFile(new URL(file, root), "utf8")).trim()));
  }
});

test("test-vault installer copies only BRAT files without overwriting data", async t => {
  const vault = await mkdtemp(join(tmpdir(), "personal-tools-install-"));
  t.after(() => rm(vault, { recursive: true, force: true }));
  await mkdir(join(vault, ".obsidian"));
  const install = () => execFileSync(process.execPath, [fileURLToPath(new URL("scripts/build.mjs", root)), "--install", vault]);
  const installed = join(vault, ".obsidian", "plugins", manifest.id);
  const files = ["main.js", "manifest.json", "styles.css"];
  install();
  assert.deepEqual((await readdir(installed)).sort(), files);
  for (const file of files) assert.deepEqual(await readFile(join(installed, file)), fromZip(file));
  const dataPath = join(installed, "data.json");
  const data = '{"test":true}\n';
  await writeFile(dataPath, data);
  install();
  assert.equal(await readFile(dataPath, "utf8"), data);
});
