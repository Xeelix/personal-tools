const messages = {
  "module": {
    "finance": "Finance",
    "habits": "Habits",
    "financeDescription": "Beancount ledger, transactions, and reports",
    "habitsDescription": "Habit calendar and records in Markdown"
  },
  "home": {
    "title": "Home",
    "open": "Open home",
    "path": "Home note",
    "today": "Today",
    "month": "Finances this month",
    "important": "Important",
    "plan": "Weekly plan",
    "projects": "Current projects",
    "error": "Could not open the home note. Check its path in Personal Tools settings.",
    "invalid": "The home block needs view: navigation"
  },
  "settings": {
    "dashboardPath": "Dashboard note path",
    "dashboardHint": "Path to a .md note from the vault root. Leave blank to use the default. Changing the path does not move any files.",
    "savePath": "Save",
    "invalidPath": "Use a separate path to a regular .md note, not a book file.",
    "openFinanceFailed": "Could not open Finance. Check the path to the dashboard note.",
    "modules": "Modules",
    "allActive": "Both modules are active.",
    "activeModule": "Active module: {{module}}.",
    "noActive": "No active modules.",
    "failed": "Could not start: {{modules}}.",
    "pending": "To apply changes, turn Personal Tools off and on again or restart Obsidian.",
    "activeNow": "Currently active.",
    "inactiveNow": "Currently inactive.",
    "invalid": "Could not read module settings. The original file was not changed.",
    "unsupported": "The settings version is not supported. The original file was not changed.",
    "loadFailed": "Could not load settings. The original file was not changed.",
    "saveFailed": "Personal Tools: could not save settings.",
    "financeDetail": "Book and display settings are on the Finance dashboard. Disabling the module leaves book files and drafts in place.",
    "calendar": "Calendar",
    "calendarDescription": "Close Settings to see the calendar after it opens.",
    "openCalendar": "Open calendar",
    "openCalendarFailed": "Personal Tools: could not open the calendar."
  }
} as const;

export default messages;
