**English** · [Русский](ru/guide.md) · [Home](../README.md)

# Finance

## Record a first purchase

Open **PT → Finance**. In an empty vault, create a book and add a card account. If you have an existing or incomplete book, check the [file layout](#files) instead of starting a second one.

1. Set an opening balance for the currency and start date if the card already has funds. This is not income.
2. Add an expense category such as Groceries. In the overview, record an expense with the account, category and amount.
3. Select the purchase under recent transactions. History highlights it in the same period. Expand the row to see the postings or open the source entry.

A refund reduces spending. Moving funds between your accounts is a transfer, not an expense. For a currency exchange, enter both actual amounts. Save appends the entry or batch to the journal.

## Read the overview

Net worth and reconciliation status are current. Income, spending and the three most recent transactions follow the selected period. A calendar week starts on Monday; the last seven days include today. Apply a past month or choose two inclusive dates. On a narrow screen the section title opens navigation.

Expand income or spending to see categories. Select one to open History for the same dates. The recent list remembers whether it was collapsed on this device. Fees increase spending. `≈` marks an estimate. Choose a display currency next to net worth. Flow amounts use the monthly average for the transaction month or the last available average. With daily rates only, the transaction date applies. Account balances use current rates.

## Account and category icons

Select an icon to preview a different one. Reset clears both overrides in the draft. Only Create or Save writes changes; Cancel discards them. Optional `icon` and `color` strings on the `open` directive override inherited styling. No migration is required.

## Search history

Opening History directly starts with all dates and no totals. The history link from the overview carries over the period and shows totals. Combine text, account, category, date and transaction type filters. Sort by date. Totals span all matching pages, not just visible rows. A category matches a whole transaction: a split receipt may include other categories. Hiding totals keeps the filters.

## Reconcile an account

The arrow expands a group; the name opens the editor. An empty currency list allows any currency. For reconciliation, use the closing balance on the statement date. Parent balances include child accounts. A match records `balance` at the start of the next day. For a mismatch, check missing or duplicate entries before accepting a correction. The last reconciliation date opens its source.

Opening balances use `Equity:Opening-Balances` when needed. Archiving keeps history. A `close` directive allows entries through the closing date.

## Value an investment

Set the account type to investment. Record deposits and withdrawals, then update the end-of-day value including cash held by the broker. The difference goes through `Equity:Finance:Revaluation`, not regular income or spending. If unchanged, only the next day’s `balance` is recorded. Use this method for an active asset account without children, costed lots or other currency balances. Individual securities need Beancount quantities, costs and prices.

## Rates

Each currency shows the rate per USD used for net worth. Expand it to compare the book and device cache. Refreshing the cache uses the network; automatic refresh is a per-device setting. Expand past monthly averages to review missing entries. Fetching a preview does not write anything; confirm the proposed lines to save them. Keep manual daily prices above the monthly averages section.

## Files

The book lives in `personal-tools/finance/`. `main.beancount.md` includes `accounts.beancount.md`, `journal.beancount.md`, `prices.beancount.md` and `categories.beancount.md` using relative paths such as `include "journal.beancount.md"`. Incomplete books block writes. Use plain Beancount without frontmatter or fenced code.

Open an active book file to edit it. The editor checks and saves after a pause. After an interrupted save, reopen the form and check whether the journal already contains the entry before retrying. Drafts are local. For competing edits, [compare both copies](recovery.md) before recording anything else.