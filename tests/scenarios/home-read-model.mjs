import assert from "node:assert/strict";

export function testHomeReadModel({ BookSnapshot, paths, periodStart }) {
  assert.equal(periodStart("2026-12-07", "week"), "2026-12-07");
  assert.equal(periodStart("2026-12-13", "week"), "2026-12-07");
  assert.equal(periodStart("2027-01-01", "week"), "2026-12-28");
  assert.equal(periodStart("2027-01-01", "month"), "2027-01-01");
  assert.equal(periodStart("2024-02-29", "month"), "2024-02-01");
  const transfers = Array.from({ length: 60 }, (_, index) => `2025-01-08 * "Перевод ${index}"
  Assets:Card  -1 TRY
  Assets:Cash  1 TRY`).join("\n\n");
  const files = {
    [paths[4]]: "",
    [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
    [paths[1]]: ["Assets:Card", "Assets:Cash", "Assets:Lots", "Liabilities:Card",
      "Equity:Opening", "Income:Salary", "Expenses:Food", "Expenses:Fees"]
      .map(account => "2024-12-01 open " + account).join("\n"),
    [paths[2]]: `2024-12-30 * "Декабрь"
  Assets:Cash  -10 USD
  Expenses:Food  10 USD

2025-01-02 * "Начало"
  Assets:Card  1000 TRY
  Equity:Opening  -1000 TRY
  Assets:Cash  100 USD
  Liabilities:Card  -25 USD
  Equity:Opening  -75 USD
  Assets:Cash  5 XYZ
  Equity:Opening  -5 XYZ

2025-01-03 * "Кафе" "Обед"
  Assets:Card  -40 TRY
  Expenses:Food  40 TRY

2025-01-03 * "Доход в лирах"
  Assets:Card  200 TRY
  Income:Salary  -200 TRY

2025-01-04 * "Возврат"
  Assets:Card  20 TRY
  Expenses:Food  -20 TRY

2025-01-05 * "Ужин"
  Assets:Card  -60 TRY
  Expenses:Food  60 TRY

2025-01-05 * "Перевод с комиссией"
  Assets:Cash  -13 USD
  Assets:Card  10 USD
  Expenses:Fees  3 USD

2025-01-05 * "Доход в долларах"
  Assets:Cash  6 USD
  Income:Salary  -6 USD

2025-01-06 * "Покупка без курса"
  Assets:Cash  -2 XYZ
  Expenses:Food  2 XYZ

2025-01-07 * "Чай"
  Assets:Cash  -1 USD
  Expenses:Food  1 USD

2025-01-07 * "Лоты"
  Assets:Lots  2 LOT {10 USD}
  Assets:Lots  3 LOT {20 USD}
  Assets:Cash  -80 USD

${transfers}

2025-01-25 * "Будущая покупка"
  Assets:Cash  -5 USD
  Expenses:Food  5 USD`,
    [paths[3]]: `2025-01-01 price USD 20 TRY
2025-01-01 price USD 100 RUB
2025-01-05 price USD 30 TRY
2025-01-07 price LOT 16 USD
2025-01-20 price XYZ 99 USD

; Средние за закрытые месяцы · за 1 USD
2025-01-01 price USD 70 TRY`,
  };

  const snapshot = new BookSnapshot(files);
  const approx = (estimate, expected) => assert.equal(Number(estimate.value).toFixed(2), expected);
  try {
    const day = "2025-01-09";
    const byCategory = snapshot.categoryFlow("2025-01-03", "2025-01-05", "TRY", "expenses");
    approx(byCategory.get("Expenses:Food"), "80.00"); // refund included
    assert.ok(byCategory.has("Expenses:Fees")); // fee in a transfer
    assert.equal(byCategory.has("Income:Salary"), false);
    const balances = snapshot.accountBalances(day);
    assert.equal(snapshot.accountBalances(day), balances);
    assert.deepEqual(balances.find(balance => balance.account === "Assets:Lots").amounts,
      [{ currency: "LOT", number: "5" }]);
    assert.deepEqual(balances.find(balance => balance.account === "Liabilities:Card").amounts,
      [{ currency: "USD", number: "-25" }]);
    assert.deepEqual(balances.find(balance => balance.account === "Assets:Card").amounts,
      [{ currency: "TRY", number: "1060" }, { currency: "USD", number: "10" }]);

    const capital = snapshot.capital(day, "TRY");
    approx(capital, "3130.00");
    assert.deepEqual(capital.missing, ["XYZ"]);
    assert.equal(snapshot.capitalUsd(day), snapshot.capital(day, "USD"));

    const cashFlow = snapshot.periodCashFlow("2025-01-01", day, "USD");
    assert.equal(snapshot.periodCashFlow("2025-01-01", day, "USD"), cashFlow);
    approx(cashFlow.income, "8.86");
    approx(cashFlow.expenses, "5.14");
    assert.deepEqual(cashFlow.expenses.monthlyRates, [{ currency: "TRY", month: "2025-01" }]);
    assert.equal(cashFlow.expenses.usedDailyRates, undefined);
    assert.deepEqual(cashFlow.expenses.missing, ["XYZ"]);
    approx(snapshot.periodCashFlow("2025-01-01", day, "RUB").expenses, "700.00");
    approx(snapshot.periodCashFlow("2025-01-01", "2025-01-20", "USD").expenses, "5.14");
    assert.deepEqual(snapshot.periodCashFlow("2025-01-01", "2025-01-20", "USD").expenses.missing, ["XYZ"]);
    assert.deepEqual(snapshot.periodCashFlow("2025-01-01", "2025-01-02", "USD").expenses,
      { value: "0", missing: [], missingDates: new Map(), conflicts: [] });
    approx(snapshot.periodCashFlow("2025-01-01", "2025-01-03", "USD", { TRY: { value: 25, date: "2025-01-04" } }).expenses, "0.57");

    const latest = snapshot.latestExpenses("2025-01-01", day);
    assert.equal(snapshot.latestExpenses("2025-01-01", day), latest);
    assert.deepEqual(latest.map(entry => entry.narration), ["Чай", "Покупка без курса", "Перевод с комиссией", "Ужин", "Обед"]);
    assert.deepEqual(latest.at(-1).postings.at(-1), { account: "Expenses:Food", number: "40", currency: "TRY" });
    assert.equal(latest.at(-1).payee, "Кафе");
    assert.equal(latest.at(-1).path, paths[2]);
    assert.match(snapshot.sourceText(latest.at(-1).path, latest.at(-1).line), /^2025-01-03 \* "Кафе" "Обед"/);
    const weekStart = "2025-01-06";
    const weekThrough = "2025-01-07";
    const week = snapshot.periodCashFlow(weekStart, weekThrough, "USD");
    approx(week.income, "0.00");
    approx(week.expenses, "1.00");
    assert.deepEqual(week.expenses.missing, ["XYZ"]);
    assert.deepEqual(snapshot.latestExpenses(weekStart, weekThrough).map(entry => entry.narration),
      ["Чай", "Покупка без курса"]);
    assert.deepEqual(snapshot.latestExpenses(weekThrough, weekThrough).map(entry => entry.narration), ["Чай"]);
    assert.deepEqual(snapshot.periodCashFlow(weekThrough, weekThrough, "USD").expenses,
      { value: "1", missing: [], missingDates: new Map(), conflicts: [] });
    assert.deepEqual(snapshot.latestExpenses("2025-01-03", "2025-01-03").map(entry => entry.narration), ["Обед"]);
    assert.deepEqual(snapshot.latestExpenses("2025-01-04", "2025-01-04"), []);
    assert.deepEqual(snapshot.latestExpenses("2025-01-09", "2025-01-24"), []);
    assert.deepEqual(snapshot.periodCashFlow("2025-01-09", "2025-01-24", "USD").expenses,
      { value: "0", missing: [], missingDates: new Map(), conflicts: [] });
    assert.throws(() => snapshot.latestExpenses(weekThrough, weekStart), /границы периода/);
    assert.throws(() => snapshot.periodCashFlow(weekThrough, weekStart, "USD"), /границы периода/);
    assert.throws(() => snapshot.latestExpenses("2025-02-30", weekThrough), /дату/);
    assert.throws(() => snapshot.periodCashFlow(weekStart, "2025-02-30", "USD"), /дату/);
    assert.equal(snapshot.latestExpenses("2024-12-01", "2024-12-15").length, 0);
  } finally {
    snapshot.free();
  }

  const offset = new BookSnapshot({
    ...files,
    [paths[3]]: files[paths[3]].split("\n\n")[0],
    [paths[2]]: `2025-01-01 * "Долг и остаток"
  Assets:Cash  20 TRY
  Liabilities:Card  -1 USD
  Equity:Opening  -20 TRY
  Equity:Opening  1 USD

2025-01-03 * "Покупка со сдачей"
  Assets:Card  -50 TRY
  Assets:Cash  10 TRY
  Expenses:Food  30 TRY
  Expenses:Fees  10 TRY

2025-01-05 * "Полный возврат"
  Assets:Card  60 TRY
  Expenses:Food  -60 TRY`,
  });
  try {
    approx(offset.capital("2025-01-02", "USD"), "0.00");
    approx(offset.capital("2025-01-02", "TRY"), "0.00");
    approx(offset.periodCashFlow("2025-01-01", "2025-01-05", "USD").expenses, "0.00");
    const [purchase, ...rest] = offset.latestExpenses("2025-01-01", "2025-01-05");
    assert.equal(rest.length, 0);
    assert.equal(purchase.narration, "Покупка со сдачей");
    assert.deepEqual(purchase.postings.filter(posting => posting.account.startsWith("Expenses:")), [
      { account: "Expenses:Food", number: "30", currency: "TRY" },
      { account: "Expenses:Fees", number: "10", currency: "TRY" },
    ]);
  } finally {
    offset.free();
  }

  const conflicted = new BookSnapshot({
    ...files, [paths[3]]: "2025-01-01 price USD 20 TRY\n2025-01-01 price TRY 0.01 USD",
  });
  try {
    const estimate = conflicted.periodCashFlow("2025-01-01", "2025-01-03", "USD").expenses;
    assert.equal(estimate.value, undefined);
    assert.deepEqual(estimate.conflicts, ["2025-01-01 TRY/USD"]);
  } finally {
    conflicted.free();
  }

  const december = {
    ...files,
    [paths[2]]: `2026-12-02 * "Ранний расход"
  Assets:Cash  -2 USD
  Expenses:Food  2 USD

2026-12-04 * "Второй расход"
  Assets:Cash  -1 USD
  Expenses:Food  1 USD

2026-12-07 * "Расход после даты курса"
  Assets:Cash  -3 USD
  Expenses:Food  3 USD`,
    [paths[3]]: "2026-12-08 price USD 100 TRY",
  };
  const cache = { TRY: { value: 40, date: "2026-12-05" } };
  const partial = new BookSnapshot(december);
  try {
    const { expenses } = partial.periodCashFlow("2026-12-01", "2026-12-07", "TRY", cache);
    assert.equal(expenses.value, "120");
    assert.deepEqual(expenses.missing, ["USD"]);
    assert.equal(expenses.usedDailyRates, true);
    assert.deepEqual(expenses.missingDates, new Map([["USD", ["2026-12-02", "2026-12-04"]]]));
    assert.deepEqual(partial.periodCashFlow("2026-12-01", "2026-12-07", "TRY").expenses.missingDates,
      new Map([["USD", ["2026-12-02", "2026-12-04", "2026-12-07"]]]));
  } finally {
    partial.free();
  }
  const complete = new BookSnapshot({
    ...december,
    [paths[3]]: "2026-12-02 price USD 39 TRY\n" + december[paths[3]],
  });
  try {
    const { expenses } = complete.periodCashFlow("2026-12-01", "2026-12-07", "TRY", cache);
    assert.equal(expenses.value, "237");
    assert.deepEqual(expenses.missingDates, new Map());
  } finally {
    complete.free();
  }

  const averages = new BookSnapshot({
    ...december,
    [paths[2]]: `2026-11-30 * "Доход за ноябрь"
  Assets:Cash  300 USD
  Income:Salary  -300 USD

2026-12-02 * "Покупка в долларах"
  Assets:Cash  -300 USD
  Expenses:Food  300 USD

2026-12-03 * "Возврат в рублях"
  Assets:Cash  82.076973 RUB
  Expenses:Food  -82.076973 RUB

2027-01-02 * "Покупка в долларах"
  Assets:Cash  -300 USD
  Expenses:Food  300 USD

2027-01-03 * "Покупка в рублях"
  Assets:Cash  -82.076973 RUB
  Expenses:Food  82.076973 RUB`,
    [paths[3]]: `2026-12-02 price USD 75 RUB
2026-12-02 price USD 45 TRY

; Средние за закрытые месяцы · за 1 USD
2026-11-01 price USD 82.076973 RUB
2026-11-01 price USD 50.24412 TRY
2027-01-01 price USD 90 RUB`,
  });
  try {
    const firstExpense = averages.periodCashFlow("2026-12-02", "2026-12-02", "RUB", cache).expenses;
    assert.equal(firstExpense.value, "24623.0919");
    assert.deepEqual(firstExpense.monthlyRates, [{ currency: "USD", month: "2026-11" }]);
    assert.equal(averages.periodCashFlow("2026-12-02", "2026-12-02", "TRY", cache).expenses.value, "15073.236");
    assert.equal(averages.periodCashFlow("2026-12-02", "2026-12-03", "TRY").expenses.value, "15022.99188");
    assert.equal(averages.periodCashFlow("2026-12-02", "2026-12-03", "USD").expenses.value, "299");
    const across = averages.periodCashFlow("2026-11-29", "2027-01-02", "RUB");
    assert.equal(across.income.value, "24623.0919");
    assert.equal(across.expenses.value, "51541.014927");
    assert.deepEqual(across.expenses.monthlyRates, [
      { currency: "USD", month: "2026-11" }, { currency: "USD", month: "2027-01" },
    ]);
    const cross = averages.periodCashFlow("2027-01-03", "2027-01-03", "TRY").expenses;
    assert.equal(Number(cross.value).toFixed(5), "50.24412");
    assert.deepEqual(cross.monthlyRates, [{ currency: "RUB", month: "2026-11" }]);
  } finally {
    averages.free();
  }

  const mixed = new BookSnapshot({
    ...files,
    [paths[3]]: `2025-01-01 price USD 20 TRY
2025-01-07 price LOT 16 USD
2025-01-20 price XYZ 99 USD

; Средние за закрытые месяцы · за 1 USD
2025-01-01 price USD 70 TRY
2025-01-01 price USD 80 TRY`,
  });
  try {
    const day = "2025-01-07";
    const { income, expenses } = mixed.periodCashFlow("2025-01-01", day, "USD");
    assert.equal(income.value, "6");
    assert.equal(expenses.value, "4");
    assert.deepEqual(expenses.conflicts, ["2025-01-01 TRY/USD"]);
    assert.deepEqual(expenses.missingDates, new Map([["XYZ", ["2025-01-06"]]]));
    assert.deepEqual(mixed.capital(day, "USD").conflicts, []);
    assert.equal(mixed.capital(day, "USD").usedDailyRates, true);
  } finally {
    mixed.free();
  }
}
