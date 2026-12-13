import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { build } from "esbuild";

// Node entry point for local tools that exercise the same engine as the plugin.
const root = new URL("../", import.meta.url);
export async function loadLedger() {
  const compiled = await build({
    absWorkingDir: fileURLToPath(root),
    stdin: {
      contents: 'export * from "./src/modules/finance/domain/ledger.ts"; export * from "./src/modules/finance/domain/rates.ts"; export { formatEstimate } from "./src/modules/finance/domain/market-prices.ts"; export { periodStart, monthReportRange, quickReportRange } from "./src/modules/finance/domain/report-period.ts"; export { directoryTree } from "./src/modules/finance/domain/directory-tree.ts";',
      resolveDir: fileURLToPath(root),
    },
    bundle: true,
    write: false,
    format: "cjs",
  });
  const module = { exports: {} };
  compileFunction(compiled.outputFiles[0].text, ["module"], { filename: "ledger.cjs" })(module);
  const wasm = await readFile(new URL("node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm", root));
  module.exports.initializeEngine(await WebAssembly.compile(wasm));
  return module.exports;
}
