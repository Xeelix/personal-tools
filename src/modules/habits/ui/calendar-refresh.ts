import { Component } from "obsidian";

// Each Markdown block follows its own window, including when a leaf is moved.
export class CalendarRefresh extends Component {
  private timer?: number;
  private midnight?: number;
  private win: Window;

  constructor(private readonly root: HTMLElement, private readonly render: () => void,
    private readonly dayChanged: () => boolean) {
    super();
    this.win = root.win;
  }

  onload() {
    this.attach(this.root.win);
    this.register(this.root.onWindowMigrated(win => {
      this.detach();
      this.attach(win);
      this.schedule();
    }));
    this.register(() => this.detach());
  }

  private attach(win: Window) {
    this.win = win;
    win.addEventListener("focus", this.checkDay);
    this.watchDay();
  }

  private detach() {
    this.win.removeEventListener("focus", this.checkDay);
    this.win.clearTimeout(this.midnight);
    this.cancelScheduled();
    this.midnight = undefined;
  }

  private checkDay = () => {
    this.watchDay();
    if (this.dayChanged()) this.schedule();
  };

  private watchDay() {
    this.win.clearTimeout(this.midnight);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    this.midnight = this.win.setTimeout(this.checkDay, next.getTime() - now.getTime() + 50);
  }

  cancelScheduled() {
    this.win.clearTimeout(this.timer);
    this.timer = undefined;
  }

  schedule() {
    this.cancelScheduled();
    this.timer = this.win.setTimeout(() => { this.timer = undefined; this.render(); }, 250);
  }
}
