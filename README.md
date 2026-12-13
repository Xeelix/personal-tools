# Personal Tools

![Personal Tools — finance and habit tracking in Obsidian](docs/assets/cover.webp)

<p align="center">
  <a href="#install-with-brat"><strong>Install with BRAT</strong></a> ·
  <a href="#finance">Finance</a> ·
  <a href="#habits">Habits</a> ·
  <a href="#weekly-review">Widgets</a> ·
  <a href="README.ru.md">Русский</a>
</p>

**Personal Tools** adds a Beancount ledger and a habit tracker to Obsidian. Use either one on its own, or put both in a note you already open every day.

Your records stay in your vault as plain text. You can log purchases and check off habits offline.

Online [exchange rates](docs/guide.md#rates) are optional. Personal Tools contacts the Bank of Russia (RUB and TRY) and Kraken (USDT/USD) only when you request rates or explicitly enable automatic refresh on that device. Automatic refresh is off by default. Providers see your IP address and rate queries (dates and currency identifiers), not your ledger or notes.

## Finance

See your net worth today and compare income and expenses for the month. Click a recent purchase to find it in your history, or open the original entry in your ledger.

![Sample ledger showing monthly totals and recent purchases in USD and EUR](docs/assets/finance.webp)

[Set up a ledger, record a purchase, or reconcile an account →](docs/guide.md)

## Habits

Check off a morning walk or a Spanish lesson, or track how many pages you read. Each habit has its own Markdown note and a calendar that shows the whole year.

![Daily check-ins and year-long calendars for walking and reading](docs/assets/habits.webp)

[Set up habits and goals →](docs/habits.md)

## Weekly review

Here’s one way to use both modules in a single note: a week of habits above this month’s cash flow.

![An Obsidian note with a week of habit check-ins and monthly cash flow](docs/assets/weekly-review.webp)

Once you’ve added habits and set up a ledger, paste this into a note and open it in Reading view:

````markdown
# Weekly review

```habit
view: week
```

## This month

```finance
view: cash-flow
period: month
```
````

[Explore the other widgets →](docs/blocks.md)

## Install with BRAT

Personal Tools is in beta. Try it in a separate vault first and back up your files before updating.

1. Install and enable **BRAT** in Obsidian’s community plugins.
2. In BRAT settings, choose **Add beta plugin** and enter `Xeelix/personal-tools`.
3. Pick a [beta release](https://github.com/Xeelix/personal-tools/releases), install it, and enable **Personal Tools**.
4. Click **PT** in the ribbon to open your home note.

The interface follows Obsidian’s language: Russian for `ru`, English otherwise. Your entries stay as written.

[Manual installation and updates](docs/installation.md) · [Recovery](docs/recovery.md)

---

[Development](docs/acceptance.md) · [Contributing](CONTRIBUTING.md) · [Checks](https://github.com/Xeelix/personal-tools/actions/workflows/checks.yml) · [GPL-3.0-only](LICENSE)
