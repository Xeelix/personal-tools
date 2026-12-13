import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, link, mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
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

for (const mode of ["streaming", "no decompression stream", "no compileStreaming"]) test(`offline WASM: ${mode}`, async () => {
  const wasm = await readFile(new URL("node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm", root));
  const views = new Map();
  let binaryReads = 0;
  const noop = () => {};
  class Component {
    addChild(child) { return child; }
    registerDomEvent = noop;
  }
  class Plugin extends Component {
    manifest = { ...manifest, dir: `.obsidian/plugins/${manifest.id}` };
    app = {
      vault: {
        adapter: { readBinary: async () => {
          binaryReads++;
        } },
        on: noop,
      },
      workspace: { on: noop, onLayoutReady: noop, iterateAllLeaves: noop },
    };
    loadData = async () => ({ modules: { habits: { enabled: false } } });
    register = noop;
    registerEvent = noop;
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
  let compiledModule;
  let instances = 0;
  let decoded = false;
  const runtime = Object.create(WebAssembly);
  runtime.compileStreaming = mode === "no compileStreaming" ? undefined : async response => {
    assert.equal(mode, "streaming");
    assert.equal(response.headers.get("Content-Type"), "application/wasm");
    return compile(await response.clone().arrayBuffer(), () => WebAssembly.compileStreaming(response));
  };
  runtime.compile = bytes => {
    assert.notEqual(mode, "streaming");
    return compile(bytes, () => WebAssembly.compile(bytes));
  };
  async function compile(bytes, run) {
    assert.ok(wasm.equals(Buffer.from(bytes)));
    if (++compiles === 1) throw Error("interrupted");
    compiledModule = await run();
    return compiledModule;
  }
  runtime.instantiateStreaming = () => assert.fail("Unexpected instantiateStreaming");
  runtime.instantiate = () => assert.fail("Unexpected instantiate");
  runtime.Module = new Proxy(WebAssembly.Module, {
    construct: () => assert.fail("Unexpected synchronous compilation"),
  });
  runtime.Instance = new Proxy(WebAssembly.Instance, {
    construct(target, args) {
      instances++;
      assert.ok(compiledModule instanceof WebAssembly.Module);
      assert.equal(args[0], compiledModule);
      return Reflect.construct(target, args);
    },
  });
  class Bytes extends Uint8Array {
    static fromBase64 = mode === "no decompression stream" ? undefined : encoded => {
      decoded = true;
      return Uint8Array.from(Buffer.from(encoded, "base64"));
    };
  }
  const decompressStream = mode === "no compileStreaming" ? class {
    constructor() { assert.fail("Unexpected streaming decompression without compileStreaming"); }
  } : DecompressionStream;
  runInNewContext(main, {
    module,
    require: id => {
      if (id === "obsidian") return obsidian;
      if (["@codemirror/state", "@codemirror/view", "@codemirror/commands", "@codemirror/search"].includes(id)) return require(id);
      assert.fail(`Unexpected runtime import: ${id}`);
    },
    window: { document: {}, setTimeout: noop, clearTimeout: noop }, TextDecoder, TextEncoder,
    console: { ...console, error: (message, error) => assert.fail(`${message}: ${error}`) },
    WebAssembly: runtime, Uint8Array: Bytes, Blob, Response,
    DecompressionStream: mode === "no decompression stream" ? undefined : decompressStream,
    fetch: () => { binaryReads++; assert.fail("Unexpected fetch"); },
    atob: encoded => { decoded = true; return atob(encoded); },
  }, { filename: "main.js" });
  const plugin = new module.exports.default();
  await plugin.onload();
  const { plugin: finance } = views.get("personal-tools-dashboard")({});
  assert.equal(decoded, false);
  assert.equal(compiles, 0);
  assert.equal(instances, 0);
  const failed = finance.engine();
  assert.equal(finance.engine(), failed);
  await assert.rejects(failed, /interrupted/);
  assert.equal(instances, 0);
  const request = finance.engine();
  assert.notEqual(request, failed);
  assert.equal(finance.engine(), request);
  const engine = await request;
  assert.equal(finance.engine(), request);
  const rootBook = "2025-01-01 open Assets:Cash USD\n";
  assert.deepEqual(Array.from(engine.accountDescriptions(rootBook).keys()), ["Assets:Cash"]);
  assert.equal(binaryReads, 0, "WASM must be embedded");
  assert.ok(decoded);
  assert.equal(compiles, 2);
  assert.equal(instances, 1);
});

test("release ZIP contains only BRAT files with embedded licenses", async () => {
  const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(entries.sort(), [
    "main.js", "manifest.json", "styles.css",
  ].map(file => `${manifest.id}/${file}`).sort());
  assert.ok(!/\.wasm\b/i.test(main), "main.js must not reference an external WASM file");
  // Reconstitute the comment text to check the entire attribution, not just package names.
  const commentText = main.split(/\r?\n/).filter(line => line.startsWith("// ")).map(line => line.slice(3)).join("\n");
  assert.doesNotMatch(commentText, /@(?:codemirror|lezer)\//);
  for (const file of ["LICENSE", "node_modules/@rustledger/wasm/LICENSE", "node_modules/fflate/LICENSE", "src/modules/habits/LICENSE", "node_modules/i18next/LICENSE"]) {
    assert.ok(commentText.includes((await readFile(new URL(file, root), "utf8")).trim()));
  }
});

test("installer confines replacements to regular BRAT files in the test vault", async t => {
  const fixture = await mkdtemp(join(tmpdir(), "personal-tools-install-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const vault = join(fixture, "vault");
  const config = join(vault, ".obsidian");
  const installed = join(config, "plugins", "personal-tools");
  const out = join(fixture, "dist", "plugin");
  const scripts = join(fixture, "scripts");
  await mkdir(scripts);
  for (const file of ["build.mjs", "install-plugin.py"]) {
    await copyFile(new URL(`scripts/${file}`, root), join(scripts, file));
  }
  await mkdir(out, { recursive: true });
  await mkdir(config, { recursive: true });
  const files = ["main.js", "manifest.json", "styles.css"];
  for (const file of files) await copyFile(new URL(`dist/plugin/${file}`, root), join(out, file));
  const install = () => execFileSync(process.execPath, [join(scripts, "build.mjs"), "--install", vault], { stdio: "pipe" });

  await writeFile(join(out, "manifest.json"), JSON.stringify({ ...manifest, id: "../other" }));
  assert.throws(install, /Expected plugin id/);
  await writeFile(join(out, "manifest.json"), fromZip("manifest.json"));
  const outside = join(fixture, "outside");
  await mkdir(outside);
  await symlink(outside, join(config, "plugins"));
  assert.throws(install, /Installation failed/);
  assert.deepEqual(await readdir(outside), []);
  await unlink(join(config, "plugins"));

  install();
  assert.deepEqual((await readdir(installed)).sort(), files);
  for (const file of files) assert.deepEqual(await readFile(join(installed, file)), fromZip(file));
  const dataPath = join(installed, "data.json");
  const data = '{"test":true}\n';
  await writeFile(dataPath, data);
  const script = join(installed, "main.js");
  const other = join(installed, "other.txt");
  await writeFile(script, "old");
  await link(script, other);
  const last = join(installed, "manifest.json");
  await unlink(last);
  await symlink(dataPath, last);
  assert.throws(install, /Not a regular installation target/);
  assert.equal(await readFile(script, "utf8"), "old");
  await unlink(last);
  install();
  assert.deepEqual(await readFile(script), fromZip("main.js"));
  assert.equal(await readFile(other, "utf8"), "old");
  assert.equal(await readFile(dataPath, "utf8"), data);
  assert.deepEqual((await readdir(installed)).sort(), [...files, "data.json", "other.txt"].sort());
});
