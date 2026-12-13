import { gunzipSync } from "fflate";
import * as ledger from "../domain/ledger";

declare const RUSTLEDGER_GZIP: string;
declare const RUSTLEDGER_SIZE: number;

function decode(encoded: string) {
  const native = Uint8Array as typeof Uint8Array & { fromBase64?(text: string): Uint8Array<ArrayBuffer> };
  if (native.fromBase64) return native.fromBase64(encoded);

  // Bound the temporary binary string on older WebViews. Each chunk ends on a Base64 quartet.
  const chunk = 64 * 1024;
  const bytes = new Uint8Array(encoded.length / 4 * 3);
  let offset = 0;
  for (let i = 0; i < encoded.length; i += chunk) {
    const part = atob(encoded.slice(i, i + chunk));
    for (let j = 0; j < part.length; j++) bytes[offset++] = part.charCodeAt(j);
  }
  return bytes.subarray(0, offset);
}

function compileEmbeddedEngine() {
  const gzip = decode(RUSTLEDGER_GZIP);
  if (typeof WebAssembly.compileStreaming === "function" &&
      typeof DecompressionStream === "function" && typeof Response === "function" &&
      typeof Blob === "function" && typeof Blob.prototype.stream === "function") {
    const stream = new Blob([gzip]).stream().pipeThrough(new DecompressionStream("gzip"));
    return WebAssembly.compileStreaming(new Response(stream, { headers: { "Content-Type": "application/wasm" } }));
  }
  const bytes = new Uint8Array(RUSTLEDGER_SIZE);
  gunzipSync(gzip, { out: bytes });
  return WebAssembly.compile(bytes);
}

export async function loadEngine() {
  ledger.initializeEngine(await compileEmbeddedEngine());
  return ledger;
}