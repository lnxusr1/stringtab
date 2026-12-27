# StringTab

> Product name **StringTab** (`stringtab.com`) — decided per
> [specs/01](specs/01-vision-and-scope.md) Q3 (resolved v0.15).

Browser-based tablature editor PWA (tunefox-style, TablEdit as functional
baseline): multi-instrument editing (guitar, bass, mandolin, banjo),
server-backed accounts (log in from any browser → your library), read-only
sharing (public songs or share-to-user, for learning), `.tef`
(TablEdit format) import & export, offline editing with sync via a LAMP
backend (PHP + MySQL). English-only in v1.

## License

MIT — see [LICENSE](LICENSE).

## Repository layout

```
specs/   # specification documents (start with specs/README.md)
src/     # application code (see specs/02-architecture.md for structure)
```

## Getting started

1. **Using the app?** Start with [`docs/user-guide.md`](docs/user-guide.md)
   — the key flows (edit, import/export, share, offline/sync status).
2. Read [`specs/01-vision-and-scope.md`](specs/01-vision-and-scope.md), then
   the rest of [`specs/`](specs/README.md).
3. Configure credentials: `cp .env.example .env` and fill in — see
   [`docs/development-setup.md`](docs/development-setup.md).
4. Phase 0 tasks (spikes + scaffold) live in
   [`specs/06-roadmap-and-phases.md`](specs/06-roadmap-and-phases.md).

## Conventions

- `main` is the standard branch; phases ship via `phase/N-<slug>` branches
  and PRs.
- Code lives under `src/`; specs govern behavior and are updated alongside
  code changes.
