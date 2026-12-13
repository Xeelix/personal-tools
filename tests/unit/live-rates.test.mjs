import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/modules/finance/services/live-rates.ts"],
  bundle: true, write: false, format: "esm",
});
const { LiveRates } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));

test("live rates require a manual request or explicit device consent", async () => {
  const storage = new Map();
  const requests = [];
  let unloaded = false;
  const service = new LiveRates({
    loadLocalStorage: key => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value),
  }, async url => { requests.push(new URL(url).hostname); throw Error("offline"); }, () => unloaded, () => assert.fail());
  const key = "personal-tools:auto-rates";
  const cache = "personal-tools-live-rates";
  storage.set(cache, { rates: { TRY: { value: 12, date: "2024-03-01" }, RUB: { value: 1, date: [] } } });
  assert.deepEqual(service.cachedRates(), { TRY: { value: 12, date: "2024-03-01" } });
  for (const value of [undefined, true, "off", "true"]) {
    storage.set(key, value);
    await service.refreshRates();
  }
  assert.deepEqual(requests, []);
  await service.checkRates();
  assert.deepEqual(requests, ["www.cbr.ru", "api.kraken.com"]);
  assert.equal(service.autoRates, false);
  storage.delete(cache);
  service.setAutoRates(true);
  await service.refreshRates();
  assert.equal(requests.length, 4);
  storage.delete(cache);
  service.setAutoRates(false);
  await service.refreshRates();
  unloaded = true;
  storage.set(key, "on");
  await service.refreshRates();
  await service.checkRates();
  assert.equal(requests.length, 4);
});
