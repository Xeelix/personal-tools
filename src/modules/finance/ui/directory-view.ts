import { styleEditor } from "./icon-picker";
import { renderBadge } from "./appearance";
import { appearanceOf } from "../domain/appearance";
import { groupAmounts } from "../domain/book-snapshot";
import { accountRootLabel, tf } from "../locale";
import { setIcon, setTooltip } from "obsidian";
import { availableOn, directoryRoots, type DirectoryEdit, type DirectoryKind } from "../domain/book";
import { directoryTree, type DirectoryNode } from "../domain/directory-tree";
import { FinanceFormModal, type FinanceFormOptions } from "./finance-modal";
import { investmentValuationForm } from "./investment-valuation-form";
import type { AccountInfo, HistoryFilter } from "../domain/ledger";
import type { Finance } from "../finance";
import type { LoadedBook } from "../finance";
import { formatUnits } from "../domain/market-prices";

function iconButton(parent: HTMLElement, icon: string, label: string, cls: string) {
  const button = parent.createEl("button", {
    cls: "finance-control finance-directory-icon-button " + cls,
    attr: { type: "button", "aria-label": label },
  });
  setIcon(button, icon);
  setTooltip(button, label);
  return button;
}

function suggestedPath(name: string) {
  const text = name.normalize().trim().replace(/[^\p{L}0-9]+/gu, "-").replace(/^-|-$/g, "");
  return text.replace(/^\p{L}/u, first => first.toUpperCase());
}

function field(parent: HTMLElement, label: string, value: string, type = "text", required = false) {
  const wrapper = parent.createEl("label", { cls: "finance-form-field" });
  wrapper.createSpan({ text: label });
  const input = wrapper.createEl("input", { type, value });
  input.required = required;
  return input;
}

function accountType(parent: HTMLElement, investment: boolean, hasChildren = false) {
  const wrapper = parent.createDiv("finance-account-type");
  const label = wrapper.createEl("label", { cls: "finance-form-field" });
  label.createSpan({ text: tf($ => $.directory.accountType) });
  const select = label.createEl("select", { cls: "dropdown", attr: { "data-account-type": "" } });
  select.createEl("option", { text: tf($ => $.directory.regular), value: "ordinary" });
  select.createEl("option", { text: tf($ => $.directory.investment), value: "investment" });
  select.value = investment ? "investment" : "ordinary";
  const hint = wrapper.createEl("small", { cls: "finance-directory-detail",
    text: hasChildren ? tf($ => $.directory.investmentLeafOnly) :
      tf($ => $.directory.investmentActionHint) });
  const showHint = () => { hint.hidden = select.value !== "investment"; };
  select.onchange = showHint;
  showHint();
  return { wrapper, select };
}

export class DirectoryView {
  closeActions?: () => void;
  private dialog?: FinanceFormModal;
  private openingBalanceAccount?: string;
  private readonly pendingFocus = new Map<DirectoryKind, string>();
  private readonly expandedInactive = new Set<string>();
  private readonly collapsedBranches = new Set<string>();

  release() {
    this.closeActions?.();
    this.dialog?.dispose();
    this.openingBalanceAccount = undefined;
    this.pendingFocus.clear();
    this.expandedInactive.clear();
    this.collapsedBranches.clear();
  }

  render(
    root: HTMLElement,
    kind: DirectoryKind,
    loaded: LoadedBook,
    plugin: Finance,
    today: string,
    openHistory: (filter: HistoryFilter) => void,
    refresh: () => void,
  ): () => void {
    this.closeActions?.();
    const priorFocus = root.ownerDocument.activeElement as HTMLElement | null;
    const priorKey = priorFocus && root.contains(priorFocus) ? priorFocus.dataset.directoryFocus : undefined;
    const restoreFocus = (key?: string) => {
      if (!key || !root.isConnected || root.dataset.tab !== kind) return;
      const controls = Array.from(root.querySelectorAll<HTMLElement>("[data-directory-focus]"));
      (controls.find(node => node.dataset.directoryFocus === key) ??
        controls.find(node => node.dataset.directoryFocus === "add"))?.focus({ preventScroll: true });
    };
    const accounts = loaded.book.catalog().accounts
      .filter(item => directoryRoots[kind].includes(item.account.split(":")[0]));
    const byPath = new Map(accounts.map(account => [account.account, account]));
    const parents = new Set<string>();
    if (kind === "accounts") {
      for (const { account } of accounts)
        for (let split = account.lastIndexOf(":"); split > 0; split = account.lastIndexOf(":", split - 1))
          parents.add(account.slice(0, split));
    }
    const firstAccount = kind === "accounts" && !accounts.length;
    const balances = new Map((kind === "accounts" ? loaded.book.accountBalances(today) : [])
      .map(item => [item.account, item.amounts]));
    root.empty();
    const shell = root.createDiv("finance-directory");
    const rerender = (focus?: string) => {
      if (!shell.isConnected) return;
      if (!plugin.isCurrent(loaded)) { refresh(); return; }
      this.render(root, kind, loaded, plugin, today, openHistory, refresh);
      restoreFocus(focus);
    };
    const reveal = (account: string, inactive: boolean) => {
      const path = account.split(":");
      this.collapsedBranches.delete("group:" + path[0]);
      if (inactive) this.expandedInactive.add(path[0]);
      for (let length = 2; length < path.length; length++)
        this.collapsedBranches.delete((inactive ? "inactive:" : "") + path.slice(0, length).join(":"));
      this.pendingFocus.set(kind, "name:" + (inactive ? "inactive:" : "") + account);
    };
    const launch = (title: string, options: FinanceFormOptions, key: string) => {
      if (this.dialog?.modalEl.isConnected) return;
      this.dialog = new FinanceFormModal(plugin.app, title, options, () => {
        this.dialog = undefined;
        restoreFocus(key);
      });
      this.dialog.open();
    };
    const create = (trigger: string, context?: { path: string; label: string; declared: boolean }) => {
      let name: HTMLInputElement;
      let path: HTMLInputElement;
      let date: HTMLInputElement;
      let currencies: HTMLInputElement | undefined;
      let style: ReturnType<typeof styleEditor>;
      let type: ReturnType<typeof accountType> | undefined;
      let group = context?.path.split(":")[0] ?? directoryRoots[kind][0];
      let created: DirectoryEdit & { kind: "add" };
      const previewContext = context && (context.declared
        ? tf($ => kind === "accounts" ? $.directory.insideAccount : $.directory.insideCategory, { name: context.label })
        : tf($ => $.directory.insideGroup, { name: context.label }));
      launch(tf($ => $.directory[kind].add), {
        context: previewContext, submit: tf($ => $.directory[kind].create),
        render: fields => {
          if (!context) {
            const groups = fields.createEl("fieldset", { cls: "finance-directory-groups" });
            groups.createEl("legend", { text: tf($ => $.directory.section) });
            for (const root of directoryRoots[kind]) {
              const label = groups.createEl("label");
              const radio = label.createEl("input", { type: "radio", value: root, attr: { name: "directory-group" } });
              radio.checked = root === group;
              radio.onchange = () => {
                group = root;
                if (type) type.wrapper.hidden = group !== "Assets";
              };
              label.createSpan({ text: accountRootLabel(root) });
            }
          }
          name = field(fields, tf($ => $.directory.name), "", "text", true);
          name.dataset.initialFocus = "";
          style = styleEditor(fields, () => (context?.path ?? group) + ":", name, byPath);
          if (kind === "accounts") {
            currencies = field(fields, tf($ => $.directory.currenciesSeparatedByCommas), "");
            currencies.placeholder = tf($ => $.directory.allCurrencies);
          }
          const extra = fields.createEl("details", {
            cls: "finance-directory-form-details" + (kind === "accounts" ? " finance-account-parameters" : ""),
          });
          extra.createEl("summary", { text: kind === "accounts" ? tf($ => $.directory.accountSettings) : tf($ => $.directory.pathAndOpeningDate) });
          const advanced = extra.createDiv("finance-form-fields");
          if (kind === "accounts") {
            type = accountType(advanced, false);
            type.wrapper.hidden = group !== "Assets";
          }
          path = field(advanced, context ? tf($ => $.directory.nestedPathLabel) : tf($ => $.directory.sectionPathLabel), "");
          path.placeholder = kind === "accounts" ? tf($ => $.directory.accountPathExample) : tf($ => $.directory.categoryPathExample);
          name.oninput = () => { path.placeholder = suggestedPath(name.value); };
          date = field(advanced, tf($ => $.directory.openingDate), today, "date");
        },
        save: async () => {
          const segment = path.value.trim() || suggestedPath(name.value);
          if (!segment) {
            path.closest("details")!.open = true;
            throw Error(tf($ => $.directory.missingPath));
          }
          created = { kind: "add", directory: kind, name: name.value, appearance: style(),
            account: (context?.path ?? group) + ":" + segment, date: date.value, currencies: currencies?.value ?? "",
            investment: group === "Assets" && type?.select.value === "investment" ? true : undefined };
          await plugin.saveDirectory(created);
        },
        saved: () => {
          reveal(created.account, false);
          if (firstAccount) {
            this.openingBalanceAccount = created.account;
            if (created.date <= today) this.pendingFocus.set(kind, "opening-balance");
          }
          refresh();
        },
      }, trigger);
    };
    const selectHistory = (path: string) => openHistory(kind === "accounts" ? { account: path } : { category: path });
    const edit = (account: AccountInfo, key: string, pickIcon = false) => {
      let name = account.label;
      let style: ReturnType<typeof styleEditor>;
      let type: ReturnType<typeof accountType> | undefined;
      const selectInactive = !!account.closed && account.closed < today;
      launch(tf($ => $.directory[kind].edit), {
        submit: tf($ => $.actions.save),
        render: (fields, setForm) => {
          const input = field(fields, tf($ => $.directory.name), name, "text", true);
          input.dataset.initialFocus = "";
          style = styleEditor(fields, () => account.account, input, byPath, pickIcon);
          input.oninput = () => { name = input.value; };
          const identity = fields.createDiv("finance-form-identity");
          identity.createSpan({ text: tf($ => $.directory.pathInBook) });
          identity.createEl("code", { text: account.account });
          identity.createEl("small", { text: tf($ => $.directory.pathHint) });
          if (kind === "accounts" && account.account.startsWith("Assets:")) {
            const details = fields.createEl("details", { cls: "finance-directory-form-details finance-account-parameters" });
            details.createEl("summary", { text: tf($ => $.directory.accountSettings) });
            type = accountType(details, account.investment, parents.has(account.account));
          }
          const archive = fields.createEl("button", {
            text: account.archived ? tf($ => $.directory.restoreFromArchive) : tf($ => $.directory.archive),
            cls: "finance-directory-archive", attr: { type: "button" },
          });
          archive.onclick = () => setForm({
            title: account.archived ? tf($ => $.directory.restoreDialog) : tf($ => $.directory.archiveDialog),
            context: tf($ => account.archived ? $.directory.confirmRestore : $.directory.confirmArchive, { name: account.label }),
            submit: account.archived ? tf($ => $.directory.restore) : tf($ => $.directory.archive),
            render: content => { content.createEl("p", { text: tf($ => $.directory.archiveHint) }); },
            save: () => plugin.saveDirectory({ kind: "archive", account: account.account, archived: !account.archived, expected: account }),
            saved: () => { reveal(account.account, !account.archived || selectInactive); refresh(); },
          });
        },
        save: () => plugin.saveDirectory({ kind: "rename", account: account.account, name, appearance: style(), expected: account,
          investment: type ? type.select.value === "investment" : undefined }),
        saved: () => { reveal(account.account, !!account.archived || selectInactive); refresh(); },
      }, key);
    };
    const header = shell.createDiv("finance-directory-heading");
    header.createEl("h2", { text: tf($ => $.directory[kind].title) });
    const add = header.createEl("button", { cls: "finance-control finance-directory-create", text: kind === "accounts" ? tf($ => $.directory.addAccountButton) : tf($ => $.directory.addCategoryButton), attr: { type: "button" } });
    add.dataset.directoryFocus = "add";
    const openCreate = () => create("add");
    add.onclick = openCreate;
    const openingAccount = accounts.find(account => account.account === this.openingBalanceAccount);
    if (openingAccount && availableOn(openingAccount, today) && !balances.has(openingAccount.account) &&
        loaded.book.lastReconciliation(today)?.account !== openingAccount.account) {
      const opening = shell.createEl("button", { cls: "finance-quiet finance-opening-balance",
        text: tf($ => $.directory.enterOpeningBalance), attr: { type: "button" } });
      opening.dataset.directoryFocus = "opening-balance";
      opening.onclick = () => void plugin.openInput(openingAccount.account, "Сверка", "opening");
    }
    for (const group of directoryRoots[kind]) {
      const members = accounts.filter(item => item.account.split(":")[0] === group);
      const inactive: AccountInfo[] = [];
      const active: AccountInfo[] = [];
      for (const account of members)
        (account.archived || (account.closed && account.closed < today) ? inactive : active).push(account);
      const section = shell.createEl("section", { cls: "finance-directory-group" });
      const heading = section.createEl("h3").createEl("button", {
        cls: "finance-directory-fold", attr: { type: "button" },
      });
      const arrow = heading.createSpan({ attr: { "aria-hidden": "true" } });
      heading.createSpan({ text: accountRootLabel(group) });
      const list = section.createDiv("finance-directory-list");
      const fold = (collapsed: boolean) => {
        list.hidden = collapsed;
        heading.setAttribute("aria-expanded", String(!collapsed));
        setIcon(arrow, collapsed ? "chevron-right" : "chevron-down");
      };
      const groupKey = "group:" + group;
      heading.dataset.directoryFocus = groupKey;
      heading.onclick = () => {
        if (list.hidden) this.collapsedBranches.delete(groupKey);
        else this.collapsedBranches.add(groupKey);
        fold(!list.hidden);
      };
      fold(this.collapsedBranches.has(groupKey));
      if (kind === "accounts") {
        const totals = groupAmounts(active.flatMap(item => balances.get(item.account) ?? []));
        heading.createSpan({ cls: "finance-group-total", text: totals.map(({ number, currency }) =>
          formatUnits(number) + " " + currency).join(" · ") });
      } else heading.createSpan({ cls: "finance-group-total", text: String(active.length) });
      if (!active.length) list.createEl("p", {
        cls: "finance-directory-detail",
        text: kind === "accounts" ? tf($ => $.directory.noActiveAccounts) : tf($ => $.directory.noActiveCategories),
      });
      const renderNode = (parent: HTMLElement, node: DirectoryNode<AccountInfo>, depth: number, archivedTree: boolean) => {
        const { account, path, children } = node;
        const actionKey = (archivedTree ? "inactive:" : "") + path;
        const label = account?.label ?? node.segment.replaceAll("-", " ");
        const container = parent.createDiv({
          cls: "finance-directory-item",
          attr: { "data-path": path, "data-depth": String(depth), style: "--directory-depth:" + Math.min(depth, 5) },
        });
        if (account) container.dataset.account = account.account;
        const row = container.createDiv("finance-directory-row");
        const summary = row.createDiv("finance-directory-summary");
        const isBranch = children.length > 0;
        const collapsed = this.collapsedBranches.has(actionKey);
        const toggle = (key: string) => {
          if (collapsed) this.collapsedBranches.delete(actionKey);
          else this.collapsedBranches.add(actionKey);
          rerender(key);
        };
        if (isBranch && account) {
          const branch = iconButton(summary, collapsed ? "chevron-right" : "chevron-down",
            tf($ => collapsed ? $.directory.expand : $.directory.collapse, { name: label }), "finance-directory-chevron");
          branch.setAttribute("aria-expanded", String(!collapsed));
          branch.dataset.directoryFocus = "branch:" + actionKey;
          branch.onclick = () => toggle("branch:" + actionKey);
        }
        const nameKey = "name:" + actionKey;
        if (!account) {
          const branch = summary.createEl("button", { cls: "finance-directory-branch finance-directory-chevron",
            attr: { type: "button", "aria-expanded": String(!collapsed) } });
          branch.dataset.directoryFocus = nameKey;
          setIcon(branch.createSpan({ attr: { "aria-hidden": "true" } }), collapsed ? "chevron-right" : "chevron-down");
          setIcon(branch.createSpan({ attr: { "aria-hidden": "true" } }), collapsed ? "folder" : "folder-open");
          const text = branch.createSpan("finance-directory-name");
          text.createSpan({ text: label });
          text.createSpan({ text: tf($ => $.directory[kind].group), cls: "finance-directory-detail" });
          branch.onclick = () => toggle(nameKey);
        } else {
          const face = account.declaration ? summary.createEl("button", { cls: "finance-style-edit",
            attr: { type: "button", "aria-label": tf($ => $.directory.chooseIcon) + ": " + label } }) : summary.createSpan();
          renderBadge(face, appearanceOf(path, byPath));
          if (account.declaration) {
            setTooltip(face, tf($ => $.directory.chooseIcon) + ": " + label);
            face.dataset.directoryFocus = "style:" + actionKey;
            face.onclick = () => edit(account, face.dataset.directoryFocus!, true);
          }
          const name = summary.createDiv("finance-directory-name");
          if (account.declaration) {
            const editable = name.createEl("button", { cls: "finance-directory-edit", text: label, attr: { type: "button" } });
            editable.dataset.directoryFocus = nameKey;
            editable.onclick = () => edit(account, nameKey);
          } else name.createSpan({ text: label });
          const status = account.archived ? tf($ => $.directory.archived) : account.closed && account.closed <= today
            ? (account.closed === today ? tf($ => $.directory.closesToday) : tf($ => $.directory.closed, { date: account.closed }))
            : account.opened && account.opened > today ? tf($ => $.directory.opens, { date: account.opened }) : undefined;
          if (status) name.createDiv({ cls: "finance-directory-detail", text: status });
          if (account.investment) name.createDiv({ cls: "finance-directory-detail", text: tf($ => $.directory.investments) });
          if (kind === "accounts") {
            const values = balances.get(path) ?? account.currencies.map(currency => ({ currency, number: "0" }));
            const amounts = row.createDiv("finance-directory-amounts");
            for (const { number, currency } of values)
              amounts.createDiv({ text: formatUnits(number) + " " + currency });
          }
        }
        const actions = row.createDiv("finance-directory-actions finance-directory-row-actions");
        if (account) {
          const history = iconButton(actions, "history", tf($ => $.directory.historyFor, { name: label }), "finance-directory-history");
          history.onclick = () => selectHistory(path);
          if (account.declaration) {
            const pencil = iconButton(actions, "pencil", tf($ => $.actions.edit) + ": " + label, "finance-directory-pencil");
            pencil.dataset.directoryFocus = "pencil:" + actionKey;
            pencil.onclick = () => edit(account, "pencil:" + actionKey);
          }
        }
        const menuKey = "menu:" + actionKey;
        const menuToggle = iconButton(actions, "more-horizontal", tf($ => $.directory.actionsFor, { name: label }), "finance-directory-menu-toggle");
        menuToggle.dataset.directoryFocus = menuKey;
        menuToggle.setAttribute("aria-expanded", "false");

        if (!account && archivedTree) menuToggle.hidden = true;
        const menu = actions.createDiv("finance-popup finance-directory-menu");
        let outsideDoc: Document | undefined;
        menu.hidden = true;
        const closeMenu = (focus = false) => {
          menu.hidden = true;
          menuToggle.setAttribute("aria-expanded", "false");
          outsideDoc?.removeEventListener("pointerdown", onOutside, true);
          outsideDoc = undefined;
          if (this.closeActions === closeMenu) this.closeActions = undefined;
          if (focus) menuToggle.focus({ preventScroll: true });
        };
        const onOutside = (event: PointerEvent) => {
          if (!event.composedPath().includes(actions)) closeMenu();
        };
        menuToggle.onclick = () => {
          if (!menu.hidden) { closeMenu(); return; }
          this.closeActions?.();
          menu.hidden = false;
          menuToggle.setAttribute("aria-expanded", "true");
          this.closeActions = closeMenu;
          outsideDoc = root.ownerDocument;
          outsideDoc.addEventListener("pointerdown", onOutside, true);
          menu.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
        };
        actions.addEventListener("keydown", event => {
          if (event.key === "Escape" && !menu.hidden) { event.preventDefault(); event.stopPropagation(); closeMenu(true); }
        });
        actions.addEventListener("focusout", event => {
          const next = event.relatedTarget as Node | null;
          if (next && !actions.contains(next)) closeMenu();
          else if (!next) actions.win.setTimeout(() => {
            if (actions.isConnected && !actions.contains(root.ownerDocument.activeElement)) closeMenu();
          }, 0);
        });
        const menuAction = (text: string, cls: string, action: () => void) => {
          const button = menu.createEl("button", { cls: "finance-control " + cls, text, attr: { type: "button" } });
          button.onclick = () => { closeMenu(true); action(); };
          return button;
        };
        if (account) menuAction(tf($ => $.dashboard.history), "finance-directory-menu-history", () => selectHistory(path));
        if (account?.declaration) menuAction(tf($ => $.actions.edit), "finance-directory-menu-edit", () => edit(account, menuKey));
        if (kind === "accounts" && account && availableOn(account, today))
          menuAction(tf($ => $.directory.reconcileBalance), "finance-directory-reconcile", () => void plugin.openInput(path, "Сверка"));
        if (account?.investment && account.account.startsWith("Assets:") && availableOn(account, today) &&
            !parents.has(path)) {
          const key = menuKey;
          menuAction(tf($ => $.directory.updateValue), "finance-directory-valuation", () => {
            const values = balances.get(path);
            const unit = values?.length === 1 ? values[0].currency : "";
            launch(tf($ => $.directory.updateValue), investmentValuationForm(plugin, account, today, unit, () => {
              this.pendingFocus.set(kind, key);
              refresh();
            }), key);
          });
        }
        if (!archivedTree) {
          menuAction(kind === "accounts" ? tf($ => $.directory.addSubaccount) : tf($ => $.directory.addSubcategory),
            "finance-directory-add-child", () => create(menuKey, { path, label, declared: !!account }));
        }
        if (isBranch && !collapsed) {
          const branch = container.createDiv("finance-directory-children");
          for (const child of children) renderNode(branch, child, depth + 1, archivedTree);
        }
      };
      const renderTree = (parent: HTMLElement, entries: AccountInfo[], archivedTree: boolean) => {
        const tree = directoryTree(group, entries);
        if (tree.account) renderNode(parent, tree, 0, archivedTree);
        else for (const child of tree.children) renderNode(parent, child, 0, archivedTree);
      };
      renderTree(list, active, false);
      if (inactive.length) {
        const details = list.createEl("details", { cls: "finance-directory-inactive" });
        details.createEl("summary", { text: tf($ => $.directory.inactiveCount, { count: inactive.length }) });
        details.open = this.expandedInactive.has(group);
        details.ontoggle = () => {
          if (!details.isConnected) return;
          if (details.open) this.expandedInactive.add(group);
          else this.expandedInactive.delete(group);
        };
        renderTree(details, inactive, true);
      }
    }
    restoreFocus(this.pendingFocus.get(kind) ?? priorKey);
    this.pendingFocus.delete(kind);
    return openCreate;
  }
}
