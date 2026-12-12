import assert from "node:assert/strict";
import { build } from "esbuild";

const result = await build({
  stdin: { contents: 'export * from "./src/module-settings"; export * from "./src/i18n"', resolveDir: new URL("..", import.meta.url).pathname },
  bundle: true, write: false, format: "esm", logLevel: "silent",
});
const { ModuleSettings, activateModules, resolveLanguage, getLanguage, setLanguage, t, i18n } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
const makeStore = (saved, write = async () => {}) => ModuleSettings.load({ loadData: async () => saved, saveData: write });
const empty = await makeStore(null);
assert.equal(empty.dashboardPath("home"), "personal-tools/Home.md");
assert.equal(empty.dashboardPath("finance"), "personal-tools/Finance.md");
assert.equal(empty.dashboardPath("habits"), "personal-tools/Habits.md");
let portable;
const source = await makeStore({modules:{habits:{prefs:{folder:"Private",color:"#123456"}}}}, async data => { portable = data.paths; });
await source.setDashboardPath("finance", "Notes/Budget.md");
const target = await makeStore({paths: portable});
assert.equal(target.dashboardPath("finance"), "Notes/Budget.md");
assert.equal(target.habitsPrefs(), undefined);
assert.deepEqual(portable, {finance: "Notes/Budget.md"});
await source.setDashboardPath("finance", "");
assert.equal(source.dashboardPath("finance"), "personal-tools/Finance.md");
assert.equal(empty.enabled("finance"), true);
assert.equal(empty.enabled("habits"), true);
assert.equal(resolveLanguage("ru"), "ru");
assert.equal(resolveLanguage("ru-RU"), "ru");
assert.equal(resolveLanguage("en"), "en");
assert.equal(resolveLanguage("fr"), "en");
assert.equal(resolveLanguage(undefined), "en");
await setLanguage(resolveLanguage("ru"));
assert.equal(i18n.resolvedLanguage, "ru");
assert.equal(t($ => $.settings.modules), "Модули");
await setLanguage(resolveLanguage("en-GB"));
assert.equal(getLanguage(), "en");
assert.equal(t($ => $.settings.modules), "Modules");
assert.equal(t($ => $.settings.activeModule, { module: "Habits & more" }), "Active module: Habits & more.");
await setLanguage("ru");

for (const finance of [true, false]) for (const habits of [true, false]) {
  const state = await makeStore({ modules: { finance: { enabled: finance }, habits: { enabled: habits } } });
  const calls = [];
  const result = await activateModules(state, { finance: () => calls.push("finance"), habits: () => calls.push("habits") });
  assert.deepEqual(calls, [finance && "finance", habits && "habits"].filter(Boolean));
  assert.deepEqual([...result.active], calls);
}
const isolated = await activateModules(empty, { finance: () => { throw new Error("test"); }, habits: () => {} });
assert.deepEqual([...isolated.active], ["habits"]);
assert.equal(isolated.failed.get("finance").message, "test");

const writes = [];
const store = await makeStore({ untouched: "keep", modules: { habits: { prefs: { folder: "old-folder" } } } }, async data => { writes.push(data); });
await Promise.all([store.setEnabled("finance", false), store.setHabitsPrefs({ folder: "changed" })]);
assert.equal(writes.length, 2);
assert.equal(writes[1].untouched, "keep");
assert.equal(writes[1].modules.finance.enabled, false);
assert.equal(writes[1].modules.habits.prefs.folder, "changed");
assert.equal((await makeStore(writes[1])).enabled("finance"), false);
const readOnly = await makeStore({ schemaVersion: 99 }, () => assert.fail("new schema must not be overwritten"));
assert.ok(readOnly.issue);
await assert.rejects(readOnly.setEnabled("habits", false));
const failed = await makeStore(null, async () => { throw Error("disk"); });
await assert.rejects(failed.setEnabled("habits", false), /disk/);
assert.equal(failed.enabled("habits"), true);
console.log("Проверены язык Obsidian, настройки и четыре комбинации включения модулей.");
