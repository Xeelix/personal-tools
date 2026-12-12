[English](../acceptance.md) · **Русский** · [Главная](../../README.ru.md)

# Разработка

Для сборки нужны Node.js, npm и `zip`. Команды из корня репозитория:

```sh
npm ci
npm test
npm run build
npm run package
```

`npm test` работает с вымышленными данными. Сборка проверяет типы, а упаковка дополнительно создаёт `dist/personal-tools-<version>.zip`. `npm run watch` пересобирает JS и CSS. После изменения манифеста процесс нужно перезапустить. `npm run benchmark` измеряет скорость чтения книги без интерфейса.

## Где искать код

- [Запуск плагина](../../src/main.ts) и [навигация](../../src/navigation.ts)
- [Хранение настроек](../../src/module-settings.ts) и [страница настроек](../../src/settings-tab.ts)
- [Финансы](../../src/modules/finance/index.ts) и [привычки](../../src/modules/habits/index.ts)
- [Общий CSS](../../src/styles/index.css). Стили разделов лежат в самих модулях.

В работающем плагине доступны API браузера и Obsidian. RustLedger входит в сборку, поэтому отдельный файл WASM для чистой установки не нужен. В релизе должны остаться лицензии и сведения об исходниках.

## Проверка в Obsidian

На Mac нужен Obsidian в `/Applications`. Для каждого сценария создаётся временное хранилище. Достаточно выбрать подходящую проверку:

```sh
npm run test:obsidian -- --setup
npm run test:obsidian -- --modules
npm run test:obsidian -- --modules --locale=en
```

Другие сценарии: `--history`, `--overview-months`, `--editor-search`, `--editor-routing`, `--markdown`, `--investment`, `--benchmark`. Для проверки обновления именно с версии 0.6.0 есть `--modules-upgrade-from=/path/to/previous/personal-tools`. Узкое окно не заменяет проверку на Android.

`npm run install:plugin -- "/path/to/test vault"` записывает файлы в указанное хранилище. Для тестов нужна отдельная папка без личных данных. Перед релизом стоит проверить [установку](installation.md) с нуля, сравнить три отдельных файла с архивом и открыть финансы без интернета.
