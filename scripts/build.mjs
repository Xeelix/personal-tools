import { context, build } from "esbuild";
import { gzipSync } from "node:zlib";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const [mode, vault] = process.argv.slice(2);
const vaultPath = vault && resolve(vault);
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const out = "dist/plugin";
const bratFiles = ["main.js", "manifest.json", "styles.css"];

async function copyPlugin(destination, files) {
  await Promise.all(files.map(file => stat(resolve(out, file))));
  await mkdir(destination, { recursive: true });
  await Promise.all(files.map(file => copyFile(resolve(out, file), resolve(destination, file))));
}

if (mode === "--install") {
  if (!vaultPath) throw new Error("Provide the path to a test Obsidian vault.");
  const config = resolve(vaultPath, ".obsidian");
  const directory = await stat(config).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!directory?.isDirectory())
    throw new Error("Open the test vault in Obsidian first: " + vaultPath);
  const { id } = JSON.parse(await readFile(resolve(out, "manifest.json"), "utf8"));
  const destination = resolve(config, "plugins", id);
  await copyPlugin(destination, bratFiles);
  console.log(destination);
  process.exit(0);
}

const wasm = await readFile("node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm");
const options = {
  entryPoints: { main: "src/main.ts", styles: "src/styles/index.css" },
  outdir: out,
  bundle: true,
  platform: "browser",
  format: "cjs",
  target: "es2020",
  external: ["obsidian", "@codemirror/state", "@codemirror/view"],
  define: {
    "import.meta.url": '""',
    RUSTLEDGER_GZIP: JSON.stringify(gzipSync(wasm, { level: 9 }).toString("base64")),
    RUSTLEDGER_SIZE: String(wasm.length),
  },
  minify: mode !== "--watch",
  legalComments: "inline",
  metafile: true,
  write: false,
  plugins: [{
    name: "third-party-notices",
    setup(builder) {
      builder.onEnd(async ({ errors, metafile, outputFiles }) => {
        if (errors.length || !metafile) return;
        const packageDirs = new Set();
        for (const output of Object.values(metafile.outputs)) {
          for (const [file, input] of Object.entries(output.inputs)) {
            const packageDir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1];
            if (input.bytesInOutput && packageDir) packageDirs.add(packageDir);
          }
        }
        const projectLicense = (await readFile("LICENSE", "utf8")).trim();
        const notices = await Promise.all([...packageDirs].sort().map(async directory => {
          const { name, version, repository } = JSON.parse(await readFile(resolve(directory, "package.json"), "utf8"));
          const license = await readFile(resolve(directory, "LICENSE"), "utf8");
          const source = typeof repository === "string" ? repository : repository?.url;
          const revision = name === "@rustledger/wasm" && version === "0.25.0"
            ? "https://github.com/rustledger/rustledger/tree/e94ad993158e348f992c8254536c88efd129170b" : null;
          return [name + " " + version, source, revision, license.trim() === projectLicense ? "See project license above" : "\n" + license.trim()].filter(Boolean).join("\n");
        }));
        const noticeText = notices.join("\n\n") + "\n";
        // Prefix every JS line terminator; notice text cannot close or escape the comment.
        const banner = ("Personal Tools\n\n" + projectLicense + "\n\nThird-party notices\n\n" + noticeText.trim())
          .split(/\r\n|[\n\r\u2028\u2029]/).map(line => "// " + line).join("\n") + "\n";
        await Promise.all(outputFiles.map(file => writeFile(file.path, file.path === resolve(out, "main.js")
            ? banner + file.text : file.contents)));
      });
    },
  }],
};

await mkdir(out, { recursive: true });
await Promise.all([
  rm(resolve(out, "rustledger.wasm"), { force: true }),
  copyFile("manifest.json", resolve(out, "manifest.json")),
]);

if (mode === "--watch") {
  const compiler = await context(options);
  await compiler.watch();
  console.log("Watching for changes. Output: " + out);
} else {
  await build(options);
  if (mode === "--package") {
    const { id, version } = JSON.parse(await readFile(resolve(out, "manifest.json"), "utf8"));
    const { name } = JSON.parse(await readFile("package.json", "utf8"));
    const staging = await mkdtemp("dist/package-");
    try {
      const archive = resolve(staging, name + ".zip");
      await copyPlugin(resolve(staging, id), bratFiles);
      execFileSync("zip", ["-q", "-X", archive, ...bratFiles.map(file => id + "/" + file)], {
        cwd: staging,
      });
      const target = "dist/" + name + "-" + version + ".zip";
      await rename(archive, target);
      console.log(target);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
