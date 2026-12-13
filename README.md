<p align="right">
  <a href="README.ru.md"><img src="docs/assets/languages.svg" width="18" height="18" alt="" align="absmiddle"> Русский</a>
</p>

![Personal Tools — finance and habit tracking in Obsidian](docs/assets/cover.webp)

<p align="center">
  <a href="https://github.com/Xeelix/personal-tools/releases"><img alt="Beta" src="https://img.shields.io/github/v/release/Xeelix/personal-tools?include_prereleases&amp;label=Beta&amp;color=514077&amp;labelColor=25252e"></a>
  <a href="manifest.json"><img alt="Obsidian 1.8.7+" src="https://img.shields.io/badge/Obsidian-1.8.7%2B-514077?labelColor=25252e"></a>
  <a href="LICENSE"><img alt="GPL-3.0-only" src="https://img.shields.io/badge/License-GPL--3.0-514077?labelColor=25252e"></a>
</p>

**Personal Tools** brings habit tracking and personal finance to Obsidian. Use either module on its own or add both to the same note.

<p align="center">
  <strong><a href="#install-with-brat">Installation</a></strong> &nbsp; · &nbsp; <a href="#documentation">Documentation</a>
</p>

- **Open formats.** Habits live in Markdown notes and transactions in plain-text Beancount files. Open and edit them without the plugin or an export step.
- **Offline use.** Log habits, record transactions and calculate balances without an internet connection. Online exchange rates are optional.

*All screenshots and examples use fictional data.*

## Habits

### Weekly goals

Choose specific weekdays or set a weekly target. For example, a goal of four walks a week can be met on any four days. The table below shows six walks because the tracker keeps counting after the goal is met.

![Weekly tracker with daily checkmarks and progress toward each goal](docs/assets/week.webp)

Use a checkmark for a walk, a page count for reading or a checklist of exercises for a workout.

### Year at a glance and monthly calendar

Each square represents one day. The year grid shows active periods and breaks. Each card also shows the current streak and progress for the week.

![Year grids for morning walks, piano practice and reading](docs/assets/habits.webp)

Open a card to add or correct a past entry. The calendar opens over the note so the list stays in place.

<details>
<summary>Monthly calendar example</summary>

<p align="center"><img src="docs/assets/month.webp" width="540" alt="December check-ins with current and best streaks"></p>

</details>

## Finance

The overview shows current net worth alongside income and expenses for the selected period. Select a transaction to see the account and category or open the original journal entry.

![Finance overview with December totals and recent transactions](docs/assets/finance.webp)

### How the ledger works

The $18.50 book purchase in the overview takes three lines in the Beancount journal:

```text
2026-12-14 * "The Left Hand of Darkness"
  Assets:Card  -18.50 USD
  Expenses:Books
```

The card balance drops by $18.50 and spending on books increases by the same amount. Enter the amount once and the ledger calculates the other side of the entry. A transfer between your own accounts changes the balances without adding to your expenses.

**Rustledger is built into the plugin.** It checks entries and calculates balances locally. There’s no need to install Python or Beancount separately.

## Widgets

Embed part of either module in a regular note. For example, show account balances on a home page or just a few habits in a weekly plan. Widgets use the original files, so there’s no need to maintain a second set of records.

[Build a dashboard with widgets →](docs/blocks.md)

## Install with BRAT

Personal Tools is in beta. Try it in a separate vault first and back up your files before updating.

1. Install and enable **BRAT** in Obsidian’s community plugins.
2. In BRAT settings, choose **Add beta plugin** and enter `Xeelix/personal-tools`.
3. Pick a [beta release](https://github.com/Xeelix/personal-tools/releases), install it, and enable **Personal Tools**.
4. Click **PT** in the ribbon to open your home note.

The interface follows Obsidian’s language: Russian for `ru`, English otherwise. Your entries stay as written.

[Manual installation and updates](docs/installation.md) · [Recovery](docs/recovery.md)

## Exchange rates and privacy

Online [exchange rates](docs/guide.md#rates) are optional. Personal Tools contacts the Bank of Russia (RUB and TRY) and Kraken (USDT/USD) only when you request rates or explicitly enable automatic refresh on that device. Automatic refresh is off by default. Providers see your IP address and rate queries (dates and currency identifiers), not your ledger or notes.

## Documentation

- [Habits: goals, schedules and archiving](docs/habits.md)
- [Finance: transactions, categories, currencies and reconciliation](docs/guide.md)
- [Widgets: Markdown examples](docs/blocks.md)

---

[Development](docs/acceptance.md) · [Contributing](CONTRIBUTING.md) · [Checks](https://github.com/Xeelix/personal-tools/actions/workflows/checks.yml) · [GPL-3.0-only](LICENSE)
