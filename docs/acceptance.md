**English** · [Русский](ru/acceptance.md) · [Home](../README.md)

# Development

Use Node.js 24 LTS (24.15+), npm, Python 3, `zip` and `unzip` on macOS or Linux. From the repository root:

```sh
npm ci
npm run check
```

Keep optional dependencies enabled. `allowScripts` denies only the `esbuild` install script: npm installs the pinned platform binary from `@esbuild/*` instead of relying on a fallback download. If it is missing, run `npm ci --include=optional` on the build host.

`check` first matches `manifest.json` against `package.json`, both lockfile versions and `versions.json`. Then `check:plugin` runs `npm run lint` (typed ESLint and manifest), `npm run lint:css`, `npm test` (synthetic records), `npm run package` and the ZIP tests. Tag builds run the metadata check against the actual tag before `npm ci`, then call `check:plugin` directly.

Warnings fail lint. Use `npm run lint:fix` or `npm run lint:css:fix` and review the diff. `npm run typecheck` checks types alone. `npm run build` checks types and builds `dist/plugin`; packaging also creates `dist/personal-tools-<version>.zip`. `npm run dev` (alias `watch`) watches JS and CSS; restart it for manifest changes. `npm run benchmark` exercises book reads without the UI.

Keep the runtime minimum at Obsidian 1.8.7. The SDK pins CodeMirror peers; Obsidian supplies the editor modules at runtime.

- [ESLint 9 reached EOL](https://eslint.org/version-support/) on 2026-08-06. Keep 9.39.5 temporarily: `eslint-plugin-obsidianmd` 0.6.0 needs `@microsoft/eslint-plugin-sdl` 1.1.0 and `eslint-plugin-import` 2.32.0, whose peer ranges exclude ESLint 10. Retry 10 with strict peer resolution when both support it. `typescript-eslint` 8.75.0 requires TypeScript below 6.1.
- Only `eslint-plugin-n` 17.10.3 gets `minimatch` 11.0.13 instead of 9.0.9 ([advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4)). Remove this cross-major override once the upstream range includes a patched version; verify `npm ls --all`, `npm audit` and lint.
- `stylelint-config-obsidianmd` 0.1.0 requires Stylelint 17 and targets Electron 43+. On Stylelint 18 use Standard 41 plus the Obsidian restrictions and Electron 31+ for 1.8.7. Duplicate checks stay enabled; only four CodeMirror class names are exempt from kebab case in `editor.css`. [Stylelint 18 removed the single-line declaration limit](https://stylelint.io/migration-guide/to-18/); keep one declaration per line when editing CSS.

[Obsidian Workflows](https://github.com/obsidianmd/obsidian-workflows) runs in a separate read-only job with a fresh install because its scanner and local ESLint use incompatible API caches. The job copies `dist/plugin/main.js` to `dist/main.js` and compares the bytes. `build: 'false'` skips only the redundant build, not [artifact preflight](https://github.com/obsidianmd/obsidian-workflows/blob/8167caed39664214d82c86fdfa32e06d8d55f61d/src/main.ts#L120-L128). Only the tag workflow publishes prereleases.

## Code map

- [Plugin lifecycle](../src/main.ts) and [navigation](../src/core/navigation.ts)
- [Settings storage](../src/core/module-settings.ts) and [settings UI](../src/core/settings-tab.ts)
- [Finance](../src/modules/finance/index.ts) and [Habits](../src/modules/habits/index.ts)
- [CSS entry](../src/styles/index.css); keep module styles with the module.

Use browser and Obsidian APIs at runtime. The build embeds gzip-compressed RustLedger in `main.js`. On first use, Finance decompresses and compiles it with `WebAssembly.compileStreaming`. If a streaming API is missing, bundled `fflate` decompresses the bytes for asynchronous `WebAssembly.compile`. Both paths initialize RustLedger with the compiled module, without a network request or a separate WASM file.

### Adding a module

1. Create `src/modules/<id>/index.ts`. Export `register(context: ModuleContext): Dashboard` from the [shared contract](../src/core/registry.ts). Use the supplied path getter and preferences. Register cleanup with the plugin. Do not import another module's internals.
2. Add the ID, icon and translated labels to the registry, the default dashboard path to `core/paths.ts`, and a lazy loader to `main.ts`. The settings page and navigation use the active dashboards. Home widgets are optional; existing notes are never rewritten.
3. Add only the folders you need: `domain/` for rules without runtime Obsidian or DOM calls, `storage/` for file access and recovery, `services/` for external work, `ui/` for views. Keep translations in `locales/` and import `styles/index.css` from `src/styles/index.css`. Keep dependencies pointing toward the domain.
4. Prefer clear names and small functions over wrappers. Keep tests focused on data integrity, real regressions and public behavior. `npm test` discovers `tests/unit/*.test.mjs`; reusable scenarios live in `tests/scenarios/`. Check lifecycle changes in a disposable vault.

## Integration checks

On macOS, use Obsidian in `/Applications` and a disposable vault. Run the relevant scenario:

```sh
npm run test:obsidian -- --setup
npm run test:obsidian -- --forms
npm run test:obsidian -- --modules
npm run test:obsidian -- --modules --locale=en
```

Other scenarios: `--history`, `--overview-months`, `--editor-search`, `--editor-routing`, `--markdown`, `--investment`, `--benchmark`. Narrow layouts do not substitute for a physical Android check.

After building, `npm run install:plugin -- "/path/to/test vault"` requires an existing `.obsidian` directory. Use a disposable vault only. The installer refuses symlinked paths, stages three files in `.obsidian/plugins/personal-tools` and replaces each by rename, manifest last. The set is not atomic: if interrupted, rerun before reloading. It leaves `data.json` and unrelated files alone. Check [installation](installation.md) from a clean directory and compare the ZIP with the three individual release assets. Test offline finance before shipping.
