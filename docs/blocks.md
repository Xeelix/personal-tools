**English** · [Русский](ru/blocks.md) · [Home](../README.md)

# Dashboards and widgets

Paste this example into a regular note and open Reading view. Keep the blocks you want and enable the matching modules. For Finance, [set up a book](guide.md) first. Keep widgets out of `*.beancount.md` files.

Two widgets from the example below: weekly check-ins and monthly cash flow. All data is fictional.

![Weekly tracker and monthly cash flow in one note](assets/weekly-review.webp)

````markdown
```personal-tools
view: navigation
```

## This week

```habit
view: week
```

## This month

```finance
view: cash-flow
period: month
```

## Links

- [[Weekly plan]]
- [[Projects]]
````

**PT** opens the [configured home page](installation.md). A new page starts with enabled modules only. Navigation buttons refresh after a reload; edit the blocks yourself. Example links do not create notes. `[[Plan]]` opens a note, while `![[Plan#Today]]` embeds a section.

## Finance

An empty block opens the full dashboard, including transaction entry:

```finance
```

Any option turns it into a read-only widget:

```finance
view: history
period: month
limit: 3
compact: false
```

Use each key once, one per line.

- `view`: `overview` (default summary), `net-worth`, `accounts` (balances), `cash-flow` (income, expenses and net), `expenses` or `history` (recent transactions).
- `period`: `month` to date, `week` since Monday, or a month such as `2025-01`. Future months are unavailable. Net worth and balances always use today.
- `limit`: `1` to `100`, default `5`. Limits account and transaction lists, not totals.
- `compact`: `true` by default. Set `false` for more space.

Select a widget title to open Finance. Expand the period total in Cash flow or Overview. Overview also has a collapsible list of recent transactions.

For a compact list of balances, use this block:

```finance
view: accounts
```

<img src="assets/accounts.webp" width="390" alt="Five account balances in a narrow note">

## Habits

An empty block shows the calendar. Checking a habit updates its actual record.

```habit
```

Use `view: week` for the weekly tracker. Existing `today` and `day` blocks open the same tracker. The `habit` filter matches exact names:

```habit
view: week
habit: Reading, Walk
```

Omit `view` to show cards:

```habit
habit: Reading, Walk
weeks: 8
color: #56876B
```

`weeks` accepts `1` to `520`. `year: this` or `year: 2025` takes precedence. `color` is a fallback. `folder` selects the data root, not the page path. If you see code, check Reading view, the fence name and the module. For an empty list, check the folder and exact names.
