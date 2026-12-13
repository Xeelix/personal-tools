import { decimalSeparator, tf } from "../locale";
import type { FinanceFormOptions } from "./finance-modal";
import type { Finance } from "../finance";
import type { AccountInfo } from "../domain/ledger";
import { formatUnits } from "../domain/market-prices";

export function investmentValuationForm(
  plugin: Finance, account: AccountInfo, today: string, defaultCurrency: string, saved: () => void,
): FinanceFormOptions {
  let readInput: () => { account: string; date: string; currency: string; amount: string };
  let confirmed: { key: string; bookBalance: string } | undefined;
  let update: () => void;
  return {
    context: account.label,
    submit: tf($ => $.valuation.recordRevaluation),
    render: (fields, _, signal) => {
      const field = (text: string) => {
        const label = fields.createEl("label", { cls: "finance-form-field" });
        label.createSpan({ text });
        return label;
      };
      const date = field(tf($ => $.valuation.statementDate)).createEl("input", { type: "date", value: today,
        attr: { required: "", max: today, "data-valuation-date": "" } });
      if (account.opened) date.min = account.opened;
      const currencyText = account.currencies.length === 1 ? account.currencies[0] : "";
      let currency: HTMLInputElement | HTMLSelectElement | undefined;
      if (!currencyText) {
        const currencyField = field(tf($ => $.valuation.statementCurrency));
        const attr = { required: "", "data-valuation-currency": "" };
        if (account.currencies.length) {
          currency = currencyField.createEl("select", { cls: "dropdown", attr });
          currency.createEl("option", { text: tf($ => $.valuation.selectCurrency), value: "" });
          for (const value of account.currencies) currency.createEl("option", { text: value, value });
          currency.value = account.currencies.includes(defaultCurrency) ? defaultCurrency : "";
        } else currency = currencyField.createEl("input", { type: "text", value: defaultCurrency,
          attr: { ...attr, placeholder: "RUB", autocomplete: "off", autocapitalize: "characters" } });
      }
      const amount = field(tf($ => $.valuation.statementValue) + (currencyText ? " · " + currencyText : ""))
        .createEl("input", { type: "text", attr: { required: "", autocomplete: "off",
          inputmode: "decimal", placeholder: `0${decimalSeparator()}00`, "data-valuation-amount": "" } });
      (currency && !currency.value ? currency : amount).dataset.initialFocus = "";
      fields.createEl("small", { cls: "finance-valuation-hint",
        text: tf($ => $.valuation.statementValueHint) });
      const values = fields.createEl("dl", { cls: "finance-valuation-preview", attr: { "aria-live": "polite" } });
      values.createEl("dt", { text: tf($ => $.labels.perBook) });
      const book = values.createEl("dd", { text: "—", attr: { "data-valuation-book": "" } });
      values.createEl("dt", { text: tf($ => $.valuation.changeInValue) });
      const result = values.createEl("dd", { text: "—", attr: { "data-valuation-result": "" } });
      const message = fields.createEl("p", { cls: "finance-valuation-hint", attr: { role: "status" } });
      readInput = () => ({ account: account.account, date: date.value,
        currency: currencyText || currency?.value.trim().toUpperCase() || "", amount: amount.value.trim() });
      const win = fields.win;
      let timer: number | undefined;
      signal.addEventListener("abort", () => win.clearTimeout(timer), { once: true });
      let sequence = 0;
      update = () => {
        confirmed = undefined;
        const version = ++sequence;
        win.clearTimeout(timer);
        if (signal.aborted) return;
        const input = readInput();
        if (!input.date || !input.currency) {
          book.setText("—");
          result.setText("—");
          message.setText("");
          return;
        }
        result.setText("—");
        message.setText("");
        timer = win.setTimeout(async () => {
          if (!fields.isConnected) return;
          try {
            const preview = await plugin.previewInvestmentValuation(input);
            if (version !== sequence || !fields.isConnected) return;
            book.setText(formatUnits(preview.bookBalance) + " " + preview.currency);
            if (preview.difference !== undefined) {
              const difference = formatUnits(preview.difference);
              const zero = /^-?0(?:\.0+)?$/.test(preview.difference);
              const positive = !zero && !preview.difference.startsWith("-");
              result.setText((positive ? "+" : "") + difference + " " + preview.currency);
              confirmed = { key: JSON.stringify(input), bookBalance: preview.bookBalance };
              if (zero) message.setText(tf($ => $.valuation.noChange));
            }
          } catch (error) {
            if (version !== sequence || !fields.isConnected) return;
            book.setText("—");
            message.setText(error instanceof Error ? error.message : String(error));
          }
        }, 120);
      };
      for (const control of [date, amount, currency]) control?.addEventListener("input", update);
      update();
    },
    save: async () => {
      const input = readInput();
      if (!confirmed || confirmed.key !== JSON.stringify(input))
        throw Error(tf($ => $.valuation.previewRequired));
      try {
        await plugin.saveInvestmentValuation(input, confirmed.bookBalance);
      } catch (error) {
        update();
        throw error;
      }
    },
    saved,
  };
}
