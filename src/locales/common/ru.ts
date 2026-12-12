import type en from "./en";

const messages = {
  "module": {
    "finance": "Финансы",
    "habits": "Привычки",
    "financeDescription": "Книга Beancount, операции и отчёты",
    "habitsDescription": "Календарь и отметки в Markdown"
  },
  "home": {
    "title": "Главная",
    "open": "Открыть главную",
    "path": "Заметка главной страницы",
    "today": "Сегодня",
    "month": "Финансы за месяц",
    "important": "Важное",
    "plan": "План на неделю",
    "projects": "Текущие проекты",
    "error": "Не удалось открыть главную. Путь к заметке можно проверить в настройках Personal Tools.",
    "invalid": "Для блока главной нужен параметр view: navigation"
  },
  "settings": {
    "dashboardPath": "Путь к заметке",
    "dashboardHint": "Путь к файлу .md от корня хранилища. Если поле пустое, используется стандартный путь. Смена пути не перемещает файлы.",
    "savePath": "Сохранить",
    "invalidPath": "Нужен отдельный путь к обычной заметке .md, не к файлу книги.",
    "openFinanceFailed": "Не удалось открыть страницу финансов. Путь к заметке можно проверить в настройках.",
    "modules": "Модули",
    "allActive": "Оба модуля активны.",
    "activeModule": "Активен модуль «{{module}}».",
    "noActive": "Нет активных модулей.",
    "failed": "Не удалось запустить: {{modules}}.",
    "pending": "Изменения вступят в силу, если выключить и снова включить Personal Tools или перезапустить Obsidian.",
    "activeNow": "Активен сейчас.",
    "inactiveNow": "Не активен сейчас.",
    "invalid": "Не удалось прочитать настройки модулей. Исходный файл не изменён.",
    "unsupported": "Версия настроек не поддерживается. Исходный файл не изменён.",
    "loadFailed": "Не удалось загрузить настройки. Исходный файл не изменён.",
    "saveFailed": "Personal Tools: не удалось сохранить настройки.",
    "financeDetail": "Книгу и её отображение можно настроить на странице «Финансы». Если отключить модуль, файлы книги и черновики останутся.",
    "calendar": "Календарь",
    "calendarDescription": "Календарь будет виден после закрытия настроек.",
    "openCalendar": "Открыть календарь",
    "openCalendarFailed": "Personal Tools: не удалось открыть календарь."
  }
} satisfies { [G in keyof typeof en]: { [K in keyof typeof en[G]]: string } };

export default messages;
