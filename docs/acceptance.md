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

- [Plugin lifecycle](../src/main.ts) and [navigation](../src/navigation.ts)
- [Settings storage](../src/module-settings.ts) and [settings UI](../src/settings-tab.ts)
- [Finance](../src/modules/finance/index.ts) and [Habits](../src/modules/habits/index.ts)
- [CSS entry](../src/styles/index.css); keep module styles with the module.

Use browser and Obsidian APIs in runtime code. The build embeds RustLedger; a clean installation must work without an external WASM file. Keep attribution and source information with the release.

## Integration checks

On macOS, use Obsidian in `/Applications` and a disposable vault. Run the relevant scenario:

```sh
npm run test:obsidian -- --setup
npm run test:obsidian -- --modules
npm run test:obsidian -- --modules --locale=en
```

Other scenarios: `--history`, `--overview-months`, `--editor-search`, `--editor-routing`, `--markdown`, `--investment`, `--benchmark`. To test upgrading from 0.6.0 only, use `--modules-upgrade-from=/path/to/previous/personal-tools`. Narrow layouts do not substitute for a physical Android check.

`npm run install:plugin -- "/path/to/test vault"` writes to the specified vault. Never point it at a working vault for tests. Check [installation](installation.md) from a clean directory and compare the ZIP with the three individual release assets. Test offline finance before shipping.
