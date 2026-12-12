# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

The detailed engineering guide is [`AGENTS.md`](AGENTS.md) — it is authoritative for conventions, UI/theme rules, Instagram data-path gotchas, and the `docs/` map. Read it (especially **Gotchas**) before touching the renderer UI, the Python worker, the `instadown-*://` protocols, downloads, or the session/login path. This file is the quick-start view.

## Commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | electron-vite dev (renderer HMR + main/preload watch), all three processes |
| `npm run build` | Build main, preload, renderer into `out/` |
| `npm run start` | Preview the built app (run `npm run build` first) |
| `npm run typecheck` | `tsc --noEmit` for both `tsconfig.node.json` and `tsconfig.web.json` |
| `npm test` | All TypeScript tests (Vitest, `tests/**/*.test.ts`) |
| `npx vitest run tests/unit/queue.test.ts` | A single test file |
| `npm run test:py` | Python worker tests (`worker/tests/`, unittest) |
| `npm run prepare:python` | Download/verify the bundled CPython runtime into `python-runtime/` |
| `npm run dist:dir` | Build + package an unpacked app to `release/${version}/` |
| `npm run dist` | Build + package installers (NSIS/DMG/AppImage) |

- No ESLint, Prettier, or lint script is configured. Match the existing style: 2-space indent, single quotes, semicolons, trailing commas in multiline.
- Tests use no mocking libraries and no fake timers: integration tests spin up real `node:http` servers and real Python subprocesses; async assertions use the hand-rolled `waitFor(cond, ms)` helper; 30s timeout per test.
- Release: bump `package.json` version, commit, create tag `v<N>`, push the tag — `.github/workflows/release.yml` builds Win/mac/Linux and publishes the GitHub Release.

**Packaging needs the bundled runtime.** `npm run dist` / `npm run dist:dir` fail in the `afterPack` hook unless `python-runtime/<flavor>/.runtime-ok` exists, so run `npm run prepare:python` once per packaging host first (`--force` re-downloads; `INSTADOWN_NO_BUNDLED_PYTHON=1` is an escape hatch, not a supported release path). In development the app prefers `python-runtime/<flavor>/` and otherwise falls back to `INSTADOWN_PYTHON` → `python` → `python3` → `py -3`.

## Architecture

Three processes, local-first (no data leaves the machine):

```
React 19 renderer (Zustand stores)
    ⇄ window.instadown (contextBridge, src/preload)
Electron main (services + node:sqlite)
    ⇄ line-delimited JSON-RPC over stdio
Python worker (stdlib only)
```

- **Renderer** (`src/renderer/src/`) — React 19, Zustand, Tailwind 4. Talks to main only through `window.instadown`; no Node/Electron APIs. Stores: `library`, `tasks`, `settings`, `ig-account`. UI copy is bilingual (`src/renderer/src/i18n/`: `zh-CN.ts` + `en.ts`, keys typed by `MessageKey`; locale defaults to the system language — zh* → zh-CN, everything else → en — overridable in-app via `localStorage`); add keys to both locales — `tests/unit/i18n-keys.test.ts` guards parity.
- **Main** (`src/main/`) — manual dependency injection assembled in `src/main/index.ts` and passed to `registerIpc(deps)`. `TaskManager` (`services/queue.ts`) owns the queue state machine, concurrency (1–6), and **all** retry/backoff; `WorkerManager` spawns and restarts the Python subprocess; `src/main/db/repos.ts` is the only SQL layer; SQLite is Electron's built-in `node:sqlite` (WAL), opened via `openDatabase(path)`.
- **Worker** (`worker/`) — Python 3.11+ stdio JSON-RPC server: `main.py` dispatch, `provider.py` scraping, `urls.py` URL resolution, `igclient.py` HTTP. Stdlib only, no pip. Instagram access is anonymous-first: public embed metadata by default; the session cookie is used only where IG requires an account, after an anonymous attempt was rejected. Stdout carries protocol frames only — never `print()` there.
- **Contract** (`src/shared/types.ts`) — single source of truth for everything crossing IPC, including `AppError` codes. Path aliases: `@shared/*` → `src/shared/*`, `@/*` → `src/renderer/src/*`. Tailwind 4 is CSS-first via `@tailwindcss/vite` (no config file); theme colors go through semantic CSS variables (`bg-app`, `text-app`, …), never hardcoded `zinc-*`.

**Download data flow:** paste URL → renderer `parseUrl` → `parse:url` IPC → worker `resolve_post` / `get_user` → preview grid → `download:add` → `TaskManager` enqueue → Electron `net.request` transport writes a `.part` file → final file under the user's archive folder (`username/date/type`) → throttled task events update the renderer store.

**Design specs:** `docs/01`–`docs/14` are the authoritative specs (Chinese) — check the matching doc before changing a sensitive area; `docs/dev/` holds dev artifacts (reference analysis, dev report, gap-fix report).
