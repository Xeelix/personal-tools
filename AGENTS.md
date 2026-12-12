# Working on Personal Tools

Start with [README](README.md) and [development](docs/acceptance.md). Keep `AGENTS.md` in English only.

- Prefer self-documenting code, explicit dependencies and small, cohesive functions. Follow the module contract in [development](docs/acceptance.md#adding-a-module). Keep tests lean: protect data, key behavior and known regressions rather than mirroring implementation details.
- Keep changes scoped. The lead editor owns documentation. Assign independent code tasks to separate files and review the integrated result.
- Use disposable vaults with fictional data. Never use personal books, profiles or `sandbox-vault` in tests. Do not log private entries, amounts, credentials or drafts.
- For a new UI, agree on a text layout, then a prototype, before implementation. Test with DOM assertions. Take screenshots only on request.
- Keep runtime code portable between desktop and mobile. Do not silently move records or change write semantics. Ask before migrations or installing changes that affect user data.
- English is the primary language for the repository, technical comments, releases and new commits. Update the corresponding Russian documentation in the same change. Link each translation to its counterpart. Prefer short, natural Russian without formal commands. Keep identifiers, user names and data intact.
- Run `npm test` and `npm run build` for code changes. For lifecycle or UI changes add a relevant isolated Obsidian scenario. Check documentation links, commands, examples, locale placeholders and release contents. Do not document plans as shipped features.
- Keep manifest, package, lockfile and versions in sync. Only patch and minor releases unless the owner explicitly requests a major. A release tag matches the manifest exactly, without `v`.
- Installation, publication and visibility changes are separate operations. The owner has automatic backups; do not create extra manual backups unless explicitly requested. Preserve `data.json`, verify the installed files, and never push local checkpoint refs.
