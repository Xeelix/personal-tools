import { tf } from "../locale";
import { Modal, Platform, type App } from "obsidian";

let nextFinanceDialog = 0;

export function labelFinanceDialog(modal: Modal) {
  modal.titleEl.id ||= "finance-dialog-title-" + ++nextFinanceDialog;
  modal.modalEl.setAttribute("role", "dialog");
  modal.modalEl.setAttribute("aria-modal", "true");
  modal.modalEl.setAttribute("aria-labelledby", modal.titleEl.id);
}

export type FinanceFormOptions = {
  title?: string;
  context?: string;
  submit: string;
  render: (fields: HTMLElement, setForm: (options: FinanceFormOptions) => void, signal: AbortSignal) => void;
  save: () => Promise<void | FinanceFormOptions>;
  saved?: () => void;
};

export class FinanceFormModal extends Modal {
  private saving = false;
  private lifetime?: AbortController;

  constructor(app: App, private readonly heading: string, private readonly options: FinanceFormOptions,
    private readonly restoreFocus?: () => void) {
    super(app);
  }

  onOpen() {
    this.containerEl.addClass("finance-entry-container");
    this.modalEl.addClass("finance-form-modal");
    labelFinanceDialog(this);
    this.render(this.options);
  }

  close() {
    if (!this.saving) super.close();
  }

  dispose() {
    super.close();
  }

  onClose() {
    this.lifetime?.abort();
    this.contentEl.empty();
    this.restoreFocus?.();
  }

  private render(options: FinanceFormOptions) {
    this.lifetime?.abort();
    this.lifetime = new AbortController();
    const { signal } = this.lifetime;
    this.setTitle(options.title ?? this.heading);
    this.contentEl.empty();
    if (options.context) this.contentEl.createEl("p", { cls: "finance-form-context", text: options.context });
    const form = this.contentEl.createEl("form", { cls: "finance-data-form" });
    const fields = form.createDiv("finance-form-fields");
    options.render(fields, next => this.render(next), signal);
    this.modalEl.toggleClass("is-directory-editor", !!fields.querySelector(".finance-style"));
    const error = form.createDiv({ cls: "finance-form-error", attr: { role: "alert" } });
    const actions = form.createDiv("finance-form-actions");
    const cancel = actions.createEl("button", { text: tf($ => $.actions.cancel), attr: { type: "button" } });
    const submit = actions.createEl("button", { cls: "mod-cta", text: options.submit, attr: { type: "submit" } });
    cancel.onclick = () => this.close();
    // Enter in a field must not activate the browser's implicit submit button.
    form.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing && (event.target as HTMLElement).matches("input"))
        event.preventDefault();
    });
    form.onsubmit = async event => {
      event.preventDefault();
      if (event.submitter !== submit || this.saving) return;
      this.saving = true;
      error.empty();
      form.setAttribute("aria-busy", "true");
      const controls = [...form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button, select, textarea")]
        .filter(control => !control.disabled);
      for (const control of controls) control.disabled = true;
      submit.setText(tf($ => $.actions.saving));
      try {
        const next = await options.save();
        if (signal.aborted) return;
        if (next) { this.render(next); return; }
      } catch (failure) {
        if (signal.aborted) return;
        for (const control of controls) control.disabled = false;
        form.removeAttribute("aria-busy");
        submit.setText(options.submit);
        error.setText(failure instanceof Error ? failure.message : String(failure));
        submit.focus({ preventScroll: true });
        return;
      } finally {
        this.saving = false;
      }
      this.close();
      options.saved?.();
    };
    if (Platform.isDesktop) {
      // Obsidian applies its initial focus after onOpen returns.
      form.ownerDocument.defaultView?.requestAnimationFrame(() => {
        if (form.isConnected) (form.querySelector<HTMLElement>("[data-initial-focus]") ?? cancel).focus({ preventScroll: true });
      });
    }
  }
}
