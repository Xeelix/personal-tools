import assert from "node:assert/strict";

export function testDirectory(engine) {
  const { paths, BookSnapshot, directoryCandidate } = engine;
  const files = {
    [paths[4]]: "",
    [paths[0]]: paths.slice(1).map(path => 'include "' + path.split('/').pop() + '"').join("\n"),
    [paths[1]]: [
      "; Ручной комментарий",
      "2025-01-01 open Assets:Cash USD, TRY",
      '  name: "Наличные ; старые"  ; сохранить',
      '  note: "ручные метаданные"',
      "",
      "2025-01-01 open Income:Salary",
      "",
    ].join("\r\n"),
    [paths[2]]: '2025-01-01 * "Зарплата"\n  Assets:Cash  100 USD\n  Income:Salary  -100 USD\n',
    [paths[3]]: "",
  };
  const catalogEntry = (book, account) => {
    const snapshot = new BookSnapshot(book);
    try {
      return snapshot.catalog().accounts.find(entry => entry.account === account);
    } finally {
      snapshot.free();
    }
  };
  const cash = catalogEntry(files, "Assets:Cash");
  assert.equal(cash.label, "Наличные ; старые");
  const rename = { kind: "rename", account: cash.account, expected: cash, name: 'Касса "дома"' };
  const styled = directoryCandidate(files, { ...rename, appearance: { icon: "wallet", color: "violet" } });
  const styledBook = { ...files, [styled.path]: styled.after };
  const accountStyle = catalogEntry(styledBook, cash.account);
  assert.equal(accountStyle.icon, "wallet");
  assert.equal(accountStyle.color, "violet");
  assert.ok(styled.after.includes('  note: "ручные метаданные"'));
  assert.throws(() => directoryCandidate(files, { ...rename, appearance: { icon: 'a"\n  archived: TRUE' } }));
  assert.throws(() => directoryCandidate(styledBook, { ...rename, expected: { ...accountStyle, icon: "key" } }));
  assert.equal(directoryCandidate(styledBook, { ...rename, expected: accountStyle, appearance: {} }).after,
    directoryCandidate(files, rename).after);
  const changed = directoryCandidate(files, rename);
  assert.equal(changed.path, paths[1]);
  assert.equal(changed.after, files[paths[1]].replace('"Наличные ; старые"', '"Касса \\"дома\\""'));
  const renamed = { ...files, [changed.path]: changed.after };
  const renamedCash = catalogEntry(renamed, cash.account);
  assert.equal(renamedCash.label, 'Касса "дома"');
  assert.throws(() => directoryCandidate(renamed, rename), /изменилась/);
  const moved = directoryCandidate({ ...files, [paths[1]]: "; внешний комментарий\r\n" + files[paths[1]] }, rename);
  assert.equal(moved.after, "; внешний комментарий\r\n" + changed.after);
  const archive = directoryCandidate(renamed, { kind: "archive", account: cash.account, expected: renamedCash, archived: true });
  const archived = { ...renamed, [archive.path]: archive.after };
  const archivedCash = catalogEntry(archived, cash.account);
  assert.equal(archivedCash.archived, true);
  assert.match(archive.after, /open Assets:Cash USD, TRY\r\n {2}archived: TRUE\r\n/);
  const restored = directoryCandidate(archived, { kind: "archive", account: cash.account, expected: archivedCash, archived: false });
  assert.equal(catalogEntry({ ...archived, [restored.path]: restored.after }, cash.account).archived, false);
  const add = {
    kind: "add", directory: "categories", account: "Expenses:Дом:Продукты", name: "Продукты",
    currencies: "", date: "2025-01-03",
  };
  const category = directoryCandidate(archived, add);
  assert.equal(category.path, paths[4]);
  const complete = { ...archived, [category.path]: category.after };
  assert.ok(category.after.includes(add.account));
  assert.equal(catalogEntry(complete, add.account).label, "Продукты");
  assert.throws(() => directoryCandidate(complete, add));
  assert.throws(() => directoryCandidate(complete, { ...add, account: "Assets:Card" }), /раздел/i);
  const snapshot = new BookSnapshot(complete);
  try {
    assert.equal(snapshot.history({ account: cash.account }).entries.length, 1);
    assert.equal(snapshot.accountBalances("2025-01-03")
      .find(item => item.account === "Income:Salary").amounts[0].number, "-100");
  } finally {
    snapshot.free();
  }
  const categoryPath = paths[4];
  const split = {
    ...files,
    [paths[1]]: files[paths[1]].replace("2025-01-01 open Income:Salary\r\n", ""),
    [categoryPath]: "2025-01-01 open Income:Salary\n",
  };
  engine.validateBook(split);
  assert.throws(() => engine.validateBook({ ...split, [categoryPath]: "" }));
  const salary = catalogEntry(split, "Income:Salary");
  assert.equal(salary.declaration.path, categoryPath);
  const renamedSalary = directoryCandidate(split,
    { kind: "rename", account: salary.account, expected: salary, name: "Оплата труда" });
  assert.equal(renamedSalary.path, categoryPath);
  const withRename = { ...split, [categoryPath]: renamedSalary.after };
  assert.equal(catalogEntry(withRename, salary.account).label, "Оплата труда");
  const addedCategory = directoryCandidate(withRename, add);
  assert.equal(addedCategory.path, categoryPath);
  const withCategory = { ...withRename, [categoryPath]: addedCategory.after };
  assert.equal(catalogEntry(withCategory, add.account).declaration.path, categoryPath);
  engine.validateBook(withCategory);

  const broker = { ...add, directory: "accounts", account: "Assets:Broker", name: "Broker",
    currencies: "RUB", investment: true };
  const addedBroker = directoryCandidate(files, broker);
  assert.match(addedBroker.after, /open Assets:Broker RUB\r\n {2}investment: TRUE\r\n$/);
  assert.doesNotMatch(addedBroker.after, /name: "Broker"/);
  const withBroker = { ...files, [paths[1]]: addedBroker.after.replace("investment: TRUE", "investment: TRUE  ; сохранить") };
  const catalogBroker = catalogEntry(withBroker, broker.account);
  assert.equal(catalogBroker.investment, true);
  const ordinaryBroker = { kind: "rename", account: broker.account, name: "Брокер",
    expected: catalogBroker, investment: false };
  const changedBroker = directoryCandidate(withBroker, ordinaryBroker);
  assert.match(changedBroker.after, /open Assets:Broker RUB\r\n {2}name: "Брокер"\r\n {2}; сохранить\r\n$/);
  const ordinary = { ...withBroker, [paths[1]]: changedBroker.after };
  assert.equal(catalogEntry(ordinary, broker.account).investment, false);
  assert.throws(() => directoryCandidate(ordinary, ordinaryBroker), /изменилась/);
  assert.throws(() => directoryCandidate(files, { ...broker, account: "Liabilities:Card" }), /счёт активов/);
  testDirectoryTree(engine.directoryTree, cash, renamedCash, archivedCash);
}

function testDirectoryTree(directoryTree, cash, renamedCash, archivedCash) {
  const pocket = { account: "Assets:Cash:Pocket", label: "Карман" };
  const cashBack = { account: "Assets:CashBack", label: "Возврат" };
  const savings = { account: "Assets:Bank:Savings", label: "Вклад" };
  const dining = { account: "Expenses:Cash:Dinner", label: "Ужин" };
  const entries = [pocket, cashBack, savings, dining];
  const tree = directoryTree("Assets", [cash, ...entries]);
  assert.deepEqual(tree.children.map(node => node.path), ["Assets:Bank", "Assets:Cash", "Assets:CashBack"]);

  const [bank, cashNode, cashBackNode] = tree.children;
  assert.equal(bank.account, undefined);
  assert.equal(bank.children[0].account, savings);
  assert.equal(cashNode.account, cash);
  assert.equal(cashNode.children[0].account, pocket);
  assert.equal(cashBackNode.account, cashBack);
  assert.deepEqual(cashBackNode.children, []);

  const renamed = directoryTree("Assets", [renamedCash, ...entries]);
  const paths = node => [node.path, ...node.children.flatMap(paths)];
  assert.deepEqual(paths(renamed), paths(tree));
  assert.equal(renamed.children[1].account, renamedCash);

  const split = entries => [false, true].map(archived => directoryTree("Assets",
    entries.filter(entry => Boolean(entry.archived) === archived)).children[0]);
  const [activeBranch, archivedParent] = split([archivedCash, pocket]);
  assert.equal(activeBranch.path, archivedParent.path);
  assert.equal(activeBranch.account, undefined);
  assert.equal(activeBranch.children[0].account, pocket);
  assert.equal(archivedParent.account, archivedCash);

  const archivedPocket = { ...pocket, archived: true };
  const [activeParent, archivedBranch] = split([cash, archivedPocket]);
  assert.equal(activeParent.path, archivedBranch.path);
  assert.equal(activeParent.account, cash);
  assert.equal(archivedBranch.account, undefined);
  assert.equal(archivedBranch.children[0].account, archivedPocket);
}
