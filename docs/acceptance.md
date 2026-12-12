**English** · [Русский](ru/acceptance.md) · [Home](../README.md)

# Development

Use Node.js, npm and `zip`. From the repository root:

```sh
npm ci
npm test
npm run build
npm run package
```

`npm test` uses synthetic records. The build type-checks the project; packaging also creates `dist/personal-tools-<version>.zip`. `npm run watch` rebuilds JS and CSS; restart it for manifest changes. `npm run benchmark` exercises book reads without the UI.

## Code map

- [Plugin lifecycle](../src/main.ts) and [navigation](../src/core/navigation.ts)
- [Settings storage](../src/core/module-settings.ts) and [settings UI](../src/core/settings-tab.ts)
- [Finance](../src/modules/finance/index.ts) and [Habits](../src/modules/habits/index.ts)
- [CSS entry](../src/styles/index.css); keep module styles with the module.

Use browser and Obsidian APIs at runtime. The build embeds gzip-compressed RustLedger in `main.js`. The first request for the engine starts streaming decompression and asynchronous compilation. Older WebViews use bundled `fflate` for decompression. Neither path needs a network request or a separate WASM file.

### Adding a module

1. Create `src/modules/<id>/index.ts`. Export `register(context: ModuleContext): Dashboard` from the [shared contract](../src/core/registry.ts). Use the supplied path getter and preferences. Register cleanup with the plugin. Do not import another module's internals.
2. Add the ID, icon and translated labels to the registry, the default dashboard path to `core/paths.ts`, and a lazy loader to `main.ts`. The settings page and navigation use the active dashboards. Home widgets are optional; existing notes are never rewritten.
3. Add only the folders you need: `domain/` for rules without runtime Obsidian or DOM calls, `storage/` for file access and recovery, `services/` for external work, `ui/` for views. Keep translations in `locales/` and import `styles/index.css` from `src/styles/index.css`. Keep dependencies pointing toward the domain.
4. Prefer clear names and small functions over wrappers. Keep tests focused on data integrity, real regressions and public behavior. `npm test` discovers `tests/unit/*.test.mjs`; reusable scenarios live in `tests/scenarios/`. Check lifecycle changes in a disposable vault.

## Integration checks

On macOS, use Obsidian in `/Applications` and a disposable vault. Run the relevant scenario:

```sh
npm run test:obsidian -- --setup
npm run test:obsidian -- --modules
npm run test:obsidian -- --modules --locale=en
```

Other scenarios: `--history`, `--overview-months`, `--editor-search`, `--editor-routing`, `--markdown`, `--investment`, `--benchmark`. Narrow layouts do not substitute for a physical Android check.

`npm run install:plugin -- "/path/to/test vault"` writes to the specified vault. Never point it at a working vault for tests. Check [installation](installation.md) from a clean directory and compare the ZIP with the three individual release assets. Test offline finance before shipping.
