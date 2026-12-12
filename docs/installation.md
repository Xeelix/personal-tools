**English** · [Русский](ru/installation.md)

# Installation and updates

[Home](../README.md) · [Recovery](recovery.md)

Personal Tools requires Obsidian 1.8.7 or later. BRAT has its own minimum version. Before enabling Habits, disable any other plugin that handles `habit` blocks.

## Install a beta with BRAT

1. Install and enable BRAT from Community plugins.
2. In BRAT, add `Xeelix/personal-tools` and select a specific release, starting with `0.13.0`. Older ZIP-only releases do not work with BRAT.
3. Enable Personal Tools. Open **PT** in the ribbon or use the home command from the command palette.

## Install manually

Download the plugin ZIP from [Releases](https://github.com/Xeelix/personal-tools/releases), not the source archive. Extract the `personal-tools` directory under `.obsidian/plugins/`. Check for `.obsidian/plugins/personal-tools/manifest.json` and enable the plugin.

## Choose your pages

In **Settings → Personal Tools**, enable the modules you need. Reload the plugin after changing modules. Disabling a module leaves its files intact.

The default home is `Personal Tools/Home.md`. Finance opens `Personal Tools/Finance.md`, and Habits opens `habits/Habits Dashboard.md`. These are views, not the records. Each page needs a distinct vault-relative `.md` path. An empty field restores its default. Changing a path does not move files. On first open, the plugin creates a missing page but never replaces an existing one. You can add [blocks](blocks.md) yourself.

## Update or roll back

Save drafts first. Back up the plugin folder and records outside the vault. Update through BRAT or disable the plugin and replace the complete package, keeping your `data.json`. Do not run two copies. Moving from an older plugin ID also requires checking settings, shortcuts, tabs and drafts. For rollback, restore a complete compatible build and settings without replacing newer records.