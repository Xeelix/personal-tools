export default {
  extends: ["stylelint-config-standard"],
  plugins: ["stylelint-no-unsupported-browser-features"],
  ignoreDisables: true,
  rules: {
    "function-url-scheme-allowed-list": ["data"],
    "declaration-no-important": true,
    "color-named": "never",
    "selector-pseudo-class-disallowed-list": ["has"],
    "selector-type-no-unknown": true,
    "property-disallowed-list": ["all"],
    // Obsidian Workflows maps minAppVersion 1.8.7 to Electron 31.
    "plugin/no-unsupported-browser-features": [true, { browsers: ["electron >= 31"] }],
  },
  overrides: [{
    files: ["src/modules/finance/styles/editor.css"],
    rules: {
      // CodeMirror owns these case-sensitive class names.
      "selector-class-pattern": "^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*|cm-(?:searchMatch(?:-selected)?|selectionLayer|selectionBackground))$",
    },
  }],
};
