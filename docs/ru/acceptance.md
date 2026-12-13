[English](../acceptance.md) · **Русский** · [Главная](../../README.ru.md)

# Разработка

Для проверок на macOS или Linux нужны Node.js 24 LTS (24.15+), npm, Python 3, `zip` и `unzip`. Команды из корня репозитория:

```sh
npm ci
npm run check
```

Не отключайте необязательные зависимости. `allowScripts` запрещает только установочный скрипт `esbuild`: npm ставит бинарник для платформы из закреплённого пакета `@esbuild/*` без резервной загрузки. Если бинарника нет, выполните `npm ci --include=optional` на машине сборки.

`check` сначала сверяет `manifest.json` с `package.json`, обеими записями версии в lock-файле и `versions.json`. Затем `check:plugin` запускает `npm run lint` (ESLint с типами и проверкой манифеста), `npm run lint:css`, `npm test` на вымышленных данных, `npm run package` и тесты ZIP. При сборке по тегу метаданные сверяются с самим тегом до `npm ci`, затем запускается сразу `check:plugin`.

Предупреждения линтеров останавливают проверку. После `npm run lint:fix` или `npm run lint:css:fix` проверьте diff. `npm run typecheck` проверяет только типы. `npm run build` проверяет типы и собирает `dist/plugin`, упаковка дополнительно создаёт `dist/personal-tools-<version>.zip`. `npm run dev` (также `watch`) пересобирает JS и CSS. После изменения манифеста процесс нужно перезапустить. `npm run benchmark` измеряет скорость чтения книги без интерфейса.

Минимальная версия приложения — Obsidian 1.8.7. SDK задаёт точные версии зависимостей CodeMirror, а при запуске модули редактора предоставляет Obsidian.

- [Поддержка ESLint 9 закончилась](https://eslint.org/version-support/) 6 августа 2026 года. Временно оставлена 9.39.5: `eslint-plugin-obsidianmd` 0.6.0 зависит от `@microsoft/eslint-plugin-sdl` 1.1.0 и `eslint-plugin-import` 2.32.0, которые не допускают ESLint 10. Когда оба пакета добавят поддержку, повторите установку со строгой проверкой peer-зависимостей. `typescript-eslint` 8.75.0 требует TypeScript ниже 6.1.
- Только для `eslint-plugin-n` 17.10.3 заменён `minimatch` 9.0.9 на 11.0.13 ([уязвимость](https://github.com/advisories/GHSA-c859-jr93-m5j4)). Уберите замену мажорной версии, когда зависимость разрешит исправленный выпуск; проверьте `npm ls --all`, `npm audit` и линтер.
- `stylelint-config-obsidianmd` 0.1.0 требует Stylelint 17 и ориентирован на Electron 43+. Для Stylelint 18 используем Standard 41 с ограничениями Obsidian и Electron 31+ для 1.8.7. Проверки дублей включены. Исключение из kebab-case — только четыре имени классов CodeMirror в `editor.css`. [В Stylelint 18 убран лимит объявлений на строку](https://stylelint.io/migration-guide/to-18/); при правках CSS оставляйте по одному объявлению на строку.

[Obsidian Workflows](https://github.com/obsidianmd/obsidian-workflows) запускается отдельно с правами на чтение и чистой установкой: у сканера и локального ESLint несовместимые кэши API. Задача копирует `dist/plugin/main.js` в `dist/main.js` и сравнивает их побайтно. `build: 'false'` отключает только повторную сборку, а не [проверку артефакта](https://github.com/obsidianmd/obsidian-workflows/blob/8167caed39664214d82c86fdfa32e06d8d55f61d/src/main.ts#L120-L128). Предрелизы публикует только процесс по тегу.

## Где искать код

- [Запуск плагина](../../src/main.ts) и [навигация](../../src/core/navigation.ts)
- [Хранение настроек](../../src/core/module-settings.ts) и [страница настроек](../../src/core/settings-tab.ts)
- [Финансы](../../src/modules/finance/index.ts) и [привычки](../../src/modules/habits/index.ts)
- [Общий CSS](../../src/styles/index.css). Стили разделов лежат в самих модулях.

Плагин использует API браузера и Obsidian. Сборка встраивает RustLedger в `main.js` в формате gzip. При первом обращении к движку Finance распаковывает его потоком и компилирует через `WebAssembly.compileStreaming`. Если потоковый API недоступен, встроенная библиотека `fflate` распаковывает байты для асинхронной компиляции через `WebAssembly.compile`. В обоих случаях RustLedger получает готовый модуль и работает без сети и отдельного файла WASM.

### Как добавить модуль

1. Создай `src/modules/<id>/index.ts` и экспортируй `register(context: ModuleContext): Dashboard` по [общему контракту](../../src/core/registry.ts). Путь к странице получай через функцию из контекста, там же доступны настройки. При отключении плагина освобождай ресурсы. Не импортируй внутренние файлы соседних модулей.
2. Добавь идентификатор, значок и переводы в реестр, путь по умолчанию в `core/paths.ts`, отложенную загрузку в `main.ts`. Настройки и навигация используют список запущенных модулей. Виджет на главной необязателен. Существующие заметки не перезаписываются.
3. Заводи папки по необходимости: `domain/` — правила без вызовов Obsidian и DOM, `storage/` — файлы и восстановление, `services/` — внешние операции, `ui/` — интерфейс. Переводы храни в `locales/`, а `styles/index.css` подключай из `src/styles/index.css`. Логика не должна зависеть от интерфейса.
4. Предпочитай понятные имена и небольшие функции лишним обёрткам. Проверяй сохранность данных, реальные регрессии и поведение для пользователя. `npm test` находит `tests/unit/*.test.mjs`, общие сценарии лежат в `tests/scenarios/`. Изменения запуска и отключения проверяй во временном хранилище.

## Проверка в Obsidian

На Mac нужен Obsidian в `/Applications`. Для каждого сценария создаётся временное хранилище. Достаточно выбрать подходящую проверку:

```sh
npm run test:obsidian -- --setup
npm run test:obsidian -- --forms
npm run test:obsidian -- --modules
npm run test:obsidian -- --modules --locale=en
```

Другие сценарии: `--history`, `--overview-months`, `--editor-search`, `--editor-routing`, `--markdown`, `--investment`, `--benchmark`. Узкое окно не заменяет проверку на Android.

После сборки `npm run install:plugin -- "/path/to/test vault"` требует существующую папку `.obsidian`. Используйте только временное хранилище. Установщик отклоняет симлинки, готовит три временных файла в `.obsidian/plugins/personal-tools` и заменяет файлы по одному переименованием, манифест последним. Набор не атомарен: после прерывания повторите установку до перезагрузки. `data.json` и посторонние файлы остаются нетронутыми. Перед релизом проверьте [установку](installation.md) с нуля, сравните три отдельных файла с архивом и откройте финансы без интернета.
