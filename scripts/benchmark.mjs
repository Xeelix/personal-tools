import assert from "node:assert/strict";
import { loadLedger } from "./load-ledger.mjs";

const { BookSnapshot, paths } = await loadLedger();

function syntheticBook(transactions) {
  return {
    [paths[4]]: "",
    [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
    [paths[1]]: [
      "2020-01-01 open Assets:Card TRY",
      "2020-01-01 open Expenses:Food",
      "2020-01-01 open Expenses:Transport",
    ].join("\n"),
    [paths[2]]: Array.from({ length: transactions }, (_, index) => {
      const date = new Date(Date.UTC(2021, 0, 1 + Math.floor(index / 20))).toISOString().slice(0, 10);
      return date + (index % 2 === 0
        ? ' C "Кафе" "Покупка"\n  Assets:Card -35 TRY\n  Expenses:Food\n'
        : ' * "Поездка"\n  Assets:Card -10 TRY\n  Expenses:Transport\n');
    }).join("\n"),
    [paths[3]]: "2020-01-01 price USD 35 TRY\n",
  };
}

const samples = 30;
const filter = {
  from: "2022-01-01",
  through: "2022-04-30",
  account: "Assets:Card",
  category: "Expenses:Food",
  search: "Кафе",
};

function percentile(sorted, fraction) {
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(3));
}

console.log("Node " + process.version + " · " + process.platform + " " + process.arch);
console.log("50 transactions per page, one warm-up and " + samples + " samples per book size. Times in ms.");
for (const transactions of [10_000, 36_500]) {
  const files = syntheticBook(transactions);
  const timings = { openAndFirst: [], filteredPage: [], cachedPage: [], nextPage: [] };
  for (let run = 0; run <= samples; run++) {
    const start = performance.now();
    const snapshot = new BookSnapshot(files);
    try {
      const first = snapshot.history();
      const opened = performance.now() - start;
      assert.equal(first.entries.length, 50);
      assert.ok(first.next);

      let step = performance.now();
      const filtered = snapshot.history(filter);
      const filteredPage = performance.now() - step;
      assert.equal(filtered.entries.length, 50);

      step = performance.now();
      const cached = snapshot.history();
      const cachedPage = performance.now() - step;
      assert.equal(cached, first);

      step = performance.now();
      const next = snapshot.history({}, first.next);
      const nextPage = performance.now() - step;
      assert.equal(next.entries.length, 50);
      assert.notEqual(next.entries[0].id, first.entries[0].id);

      if (run > 0) {
        timings.openAndFirst.push(opened);
        timings.filteredPage.push(filteredPage);
        timings.cachedPage.push(cachedPage);
        timings.nextPage.push(nextPage);
      }
    } finally {
      snapshot.free();
    }
  }

  console.log(transactions * 2 + " postings");
  console.table(Object.fromEntries(Object.entries(timings).map(([stage, values]) => {
    const sorted = values.sort((a, b) => a - b);
    return [stage, { p50: percentile(sorted, 0.50), p95: percentile(sorted, 0.95) }];
  })));
}
