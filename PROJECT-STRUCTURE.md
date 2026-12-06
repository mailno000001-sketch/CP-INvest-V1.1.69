# PROJECT-STRUCTURE.md — The Complete Map of CP INvest

> **What this file is.** The full map of the whole app: every folder, every file, what each file does, how they connect, and what you must also update when you change something.
> **Who it is for.** Humans (written in plain words) and AI agents (dense tables an AI can parse). Reading ONLY this file is enough to know where everything lives.
> **How to use this file:** 1) jump from the table of contents to the section you need; 2) before changing anything, read §20 (change impact map) and the recipe in §19; 3) when the doc and the code disagree, the code is the truth — fix the doc as part of your task.

---

## Table of contents

- §0 Header (version stamp)
- §1 Project overview
- §2 Tech stack
- §3 Setup & commands
- §4 Directory tree
- §5 Architecture (layers, data flow, Mermaid)
- §6 Features / modules
- §7 File-by-file reference
- §8 Routes / screens / navigation
- §9 API (endpoints + external sources)
- §10 Data layer (models, storage, caches)
- §11 State management
- §12 Auth & permissions
- §13 Business rules & logic
- §14 UI system (tokens, theme, shared components)
- §15 Utilities, helpers, services
- §16 Error handling & logging
- §17 Testing
- §18 Build, deploy & CI/CD
- §19 Conventions & recipes
- §20 Change impact map
- §21 Quick task lookup
- §22 Known issues, TODOs & tech debt

---

## §0 Header

- **Last updated:** 2026-12-06 UTC
- **Last task:** "V1.1.69 the four-AI separation audit + the all-module confirmation board" — the owner's 2026-12-06 order (are the four AI rulebook engines separate, each using ONLY its own master's rules/formulas/strategies, and does each crosscheck + repair the automated signals with reasons?): the standalone audit script `scripts/ai-separation-audit.ts` (73 checks — canon separation with id-set disjointness, rulebook text isolation via line-start id matching, rulebook stats, the automated_signal + confirmation wiring in every prompt, parser isolation dropping foreign-master findings, the CONFIRM/UPGRADE/DOWNGRADE/REJECT repair semantics with the mandatory-reason law, the master whitelist) verified swing→Minervini 532 items only · short-term→Greenblatt 366 ST items only · long-term→Lynch 237 + Mukherjea 83 items only · mutual-fund→Halan 485 items only; ONE REAL BUG found and fixed: persistAiConfirmations mislabeled the LONG_TERM module's strategy as `mutualfund-ai-confirmation:halan` (the ternary fallback) — now `longterm-ai-confirmation:lynch-mukherjea` per the V1.1.68 doc claim; /api/ai-confirmations extended from swing+shortterm to ALL FOUR modules (GET board: ledger kinds SWING/EXIT/SHORT_TERM/INVEST mapped to their modules + the live mutual-fund best-funds podium rows; POST module filter accepts swing/shortterm/longterm/mutualfund/all and routes each target to its OWN engine — swing→runSwingAiDeepRead, ST→runShortTermAiDeepRead, LT→runLongTermAiDeepRead, MF→runMutualFundAiDeepRead over the podium pick); the signals-view AI confirmation panel rebuilt for four modules (per-module run buttons with the master labels + the module chip map); registry ai-signal-confirmation entry updated to the four-engine truth, registry 1.0.138→1.0.139 (235 engines unchanged), tests/api/ai-confirmations-api.test.ts extended (the INVEST→LONG_TERM lane, the MF podium→MUTUAL_FUND lane, the board podium rows, per-module strategy assertions), app 1.1.68→1.1.69, zip rebuilt. History: `git log` + `log/`. Previous task: V1.1.68 long-term two-book canon + the Long-Term AI engine — the owner's 2026-12-06 order: the two uploaded knowledge bases (PETER LYNCH LONG TERM INVEST AI.json — One Up on Wall Street 1989 + Beating the Street 1993; SAURABH MUKHARJIA LONG TERM INVEST AI.json — Coffee Can Investing 2018 + The Unusual Billionaires 2016) crosschecked item-by-item against the existing canon (329-entry ledger in lt-books-canon.ts: 243 confirmed-existing — every measured threshold verified, nothing needed fixing — 84 added-new entries resolving to 67 new canon items, 2 illustration groups), 44 PLB + 23 SMB items added to the long-term engines' principles (Lynch 159→203, Mukherjea 46→69), the NEW Long-Term AI Rulebook Engine (longterm-ai-engine.ts — the 320-item two-master rulebook, 48 code-measured vs 272 AI-judgment across 14 families; the per-name deep read + the best-stock crosscheck that names the single best long-term investment with rule-cited reasons and confirms/rejects the automated #1) wired engine→API(/api/longterm-ai)→UI (the signals Long-term tab crosscheck card, the stock dossier deep-read card, the Best Stocks view crosscheck)→tests, the short-term signals updated with the long-term quality overlay (the ST AI prompt now carries the LT readings and the LT red flags temper ST BUYs), the self-heal longterm-ai-rulebook probe added, registry 1.0.137→1.0.138 (233→235 engines), app 1.1.67→1.1.68, zip rebuilt. History: `git log` + `log/`.
- **App version:** 1.1.69 (package.json · src-tauri/tauri.conf.json · src-tauri/Cargo.toml · src-tauri/Cargo.lock in lockstep) · **Engine registry:** 1.0.139 (235 engines) · **Zip:** `public/CP INvest V1.1.69.zip` (+ `.sha256`).
- **Scale right now:** 1 page + 134 API routes · 116 terminal components + 10 shadcn blocks · 235 registered engines (214 top-level engine files + 22 rule files) · 151 market-data files · 37 root service files · 102 Prisma models · 57 documented data sources · 526 test files + 6 e2e specs.
---

## §1 Project overview

**What it does.** CP INvest is a stock and mutual-fund research terminal for the Indian market (NSE + BSE). It downloads real data from public websites (screener.in, Yahoo Finance, NSE, BSE, AMFI, and 50+ more), stores everything locally in one SQLite file, checks every stock and fund against the rules of five famous investors, and shows scores with plain-English reasons. It is a **research tool only** — it never gives buy/sell tips, never fabricates missing data (honest "no data yet" everywhere), and keeps all data on the user's own computer.

**Who uses it.** One owner-investor (plus AI agents working on the codebase). Desktop/tablet only (HD–4K); a phone sees a limited money-views screen. Ships as a web app and as a Windows offline `.exe` (Tauri 2 shell + embedded Next.js standalone server + portable Node sidecar).

**The five masters (whitelist — AGENTS.md R0-a):**

| Master | Domain | Scoring engine |
|---|---|---|
| Saurabh Mukherjea (Consistent Compounders) | Long-term | `engine/saurabh-mukherjea.ts` (owns the twin-filter kernel `saurabhMukherjeaTest`) + the 83-item two-source canon (60 AI_Structured + 23 two-book merge in `engine/lt-books-canon.ts`) consumed by `engine/longterm-ai-engine.ts` (the AI judgment layer) |
| Peter Lynch | Long-term | `engine/peter-lynch.ts` + the 237-item two-source canon (193 AI_Structured + 44 two-book merge in `engine/lt-books-canon.ts`) consumed by `engine/longterm-ai-engine.ts` (the AI judgment layer) |
| Joel Greenblatt (Magic Formula + the three-book special-situations canon) | Long-term (MF) + Short-term (special situations) | `engine/joel-greenblatt.ts` (the Magic Formula dossier) + `engine/shortterm-greenblatt-rules.ts` + `engine/shortterm-ai-engine.ts` — 375-item canon (366 ST + 9 LT) in `masters-canon.ts` |
| Mark Minervini (Trend Template + the two-book canon) | Swing trading | `engine/swing-patterns.ts` + `engine/swing-minervini-rules.ts` + `engine/swing-ai-engine.ts` + swing-* family + `swing-board.ts` — 532-item canon in `masters-canon.ts` |
| Monika Halan | Mutual funds | `engine/mf-investor-scores.ts` (the hygiene score) + `engine/mutual-fund-halan-rules.ts` + `engine/mutual-fund-ai-engine.ts` — 485-item canon (96 legacy MFI + 389 two-book MH) in `masters-canon.ts` |

**Current state.** Everything green (re-verified 2026-12-06): tsc 0 errors · eslint 0 errors · suites engine 5750/0 (223 files) · api 943 + 1 order-flake that passes standalone (120 files — the same pre-existing flake reproduced on the pristine V1.1.67 baseline) · lib 3034 pass + 13 environmental skips (0 fail, 183 files, `SANDBOX_NO_NET=1` — the network lanes skip; green with live net on the owner's machine) · e2e 17/17 (full battery on a 4GB machine; workers capped) · WIRING-MAP §3 backlog: none — every one of the 134 routes is test-referenced. `bun run dev` compiles inside the 3.9 GB sandbox under the dev memory caps (see §3/§18).

**What the app never does:** forex/commodities/crypto/F&O-per-strike/scalping (domain ban, R8) · fabricated numbers · auto-update installs (updater only notifies) · investment advice.

---

## §2 Tech stack

| Layer | Technology (version) | Used for |
|---|---|---|
| Framework | Next.js 16.1.3 (App Router; `^16.1.1`) | The single `/` page + 133 API routes; `output: "standalone"` |
| Language | TypeScript 5 (strict) | Everything; `@/*` → `./src/*` alias |
| Runtime | Bun (1.x) + Node 22 sidecar in the desktop build | `bun run dev`/`test`; portable Node runs the packaged server |
| UI library | React 19 | All components |
| Styling | Tailwind CSS 4 + `@tailwindcss/postcss` + `tw-animate-css` + `tailwindcss-animate` | `src/app/globals.css` CSS-first tokens (`term-*` ramp) + shadcn variables |
| Components | shadcn/ui New York (10 blocks in `src/components/ui/`) + Radix primitives | dialog, sheet, popover, dropdown-menu, tabs, collapsible, switch, label, input, sonner |
| Icons / motion | lucide-react 0.525 · framer-motion 12.26.2 (declared directly in package.json — no transitive dependency) | icons; layout animations in `motion-bits.tsx`/`app-shell.tsx` |
| Charts | recharts 2.15 | revenue/profit/returns/cashflow charts (`charts.tsx`) |
| Toasts | sonner 2 | via `components/ui/sonner.tsx` in layout |
| Database | Prisma 6.11 ORM + `@prisma/client` (SQLite) | 102 models, WAL mode, single file `db/custom.db` |
| PDF/Excel | jspdf 4.2 + jspdf-autotable 5.0 · exceljs 4.4 | client exports (`lib/export/export-utils.ts`); server PDF reports (`lib/reports/pdf-reports.ts`) |
| Images | sharp 0.34 | icon generation (`scripts/make-icon.mjs`) |
| Compression | fflate 0.8 | zip handling in release tooling |
| AI | z-ai-web-dev-sdk 0.0.18 (**backend only**) | the one AI gateway `lib/ai/universal.ts` (12 provider presets + keyless web-search fallback) |
| Desktop | Tauri 2 (`@tauri-apps/cli` 2.12.6) + Rust (stable, `rust-toolchain.toml`) | Windows NSIS offline installer + Android pairing shell |
| E2E | Playwright 1.65 (`@playwright/test`) | 6 golden-path specs |
| Testing | `bun test` (bunfig.toml preload) | engine/api/lib suites |
| Lint | ESLint 9 (`eslint-config-next` flat config) | `no-explicit-any` = error; non-null `!` ratcheted by `assertion-baseline.json` |

---

## §3 Setup & commands

**Install / run (this sandbox, project root `/home/z/my-project`):**

```
bun install                        deps
bun run dev                        dev server on http://localhost:3000 via scripts/dev.mjs (memory-capped sidecar; tee dev.log)
bun run build                      production build (webpack + standalone copy steps)
bun run start                      run the built standalone server
bun run lint                       ESLint
bunx tsc --noEmit                  typecheck
bun run test                       engine + api + lib suites (throwaway DB, keyless AI)
bun run test:engine                engine suite only
bun run e2e / e2e:dev              Playwright 6 specs / 17 tests (built standalone server :4173 / dev server :3000)
bun run db:generate                Prisma client (after schema edits)
bun run db:push                    schema → db/custom.db (boot auto-creates too)
bun run db:seed                    optional seed (seeds nothing when src/db/ absent, exits 0)
bun run fetch-all                  detached FETCH-ALL runner
bun run desktop:assemble|build|icon  Windows payload + tauri build + icons
```

**Maintenance scripts (run with `bun scripts/<name>.ts`):** `regen-wiring-map.ts [--check]` · `version-sync.ts` · `rollback-check.sh` (pre-flight) · `build-release-zip.ts` · `api-smoke.ts` · `coverage-gate.ts` · `assertion-watch.ts` · `perf-budget.ts` · `make-schema-template.ts` · `e2e-seed.ts` · `insert-reliance-demo-tape.ts` · `fetch-all-runner.ts` · `fetch-review-battery.ts` · `tracker-sweep.ts` · `data-fetch-simulation.ts` · `perf-check-fetch.ts` · `probe-sources.ts` · `scan-sources.mjs` · `gen-scan-literals.ts` · `import-grind.mjs` · `import-no-fy.mjs` · `complete-delete-all.ts` · `iml-crosscheck.ts` · `ai-separation-audit.ts` · `sandbox-recovery.ts` · `dev.mjs` / `start.mjs` / `port-memory.mjs` · `dev-daemon.sh` / `dev-watchdog.sh` / `warm-routes.sh` · `assemble-desktop.mjs` · `make-icon.mjs`.

**Environment variables (names only — never write values into docs):**

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLite file location. `.env` here: `file:/home/z/my-project/db/custom.db`; the shipped zip uses `file:../db/custom.db` (relative to `prisma/`). Tests override to `/tmp/cc-test-sandbox.db` |
| `CP_INVEST_ADMIN_TOKEN` | Enables admin-gated routes via `x-admin-token` header (backup, rebuild, logs-clear, self-heal, settings mutations, data-actions delete…) |
| `CP_INVEST_BOOT_ARMS=0` | Skip the 39-lane boot scheduler arming |
| `CP_INVEST_VERBOSE_LOGS=1` | Restore full console logging for a debug session |
| `CC_AI_SIMULATE_KEYLESS=1` | Hermetic keyless-AI world for tests |
| `CC_AI_CONFIG_FILE` | Custom AI-config path (test fixture) |
| `CC_TEST_RUNNER=1` | Marks test-runner context |
| `CC_DEV_MAX_OLD_SPACE_MB` | Dev sidecar node heap cap (`scripts/dev.mjs`, default 1024; floor 256) |
| `CC_DEV_TURBOPACK_MEMORY_LIMIT_MB` | Dev Turbopack memory cap (`scripts/dev.mjs` → `next.config.ts`, default 1024; floor 256; dev-only — never read by the production webpack build) |
| (in-app AI config) | Settings dialog writes `.z-ai-config` JSON (`baseUrl`, `apiKey`, `model`) next to the DB — NOT an env var; SDK lookup: app folder → `~` → `/etc` |

**External services:** none required. All 57 market-data sources are public keyless websites (§9.2). An AI key is optional (keyless degrade: DuckDuckGo→Mojeek→Bing search + regex/rule fallbacks). The database, logs, backups, and reports are local files.

---

## §4 Directory tree

Root = `/home/z/my-project` (this sandbox; the release zip unpacks the same tree without sandbox-only folders). One line per folder; file-level detail is §7.

```
CP INvest/
|-- .env                          DATABASE_URL (SQLite path)
|-- package.json                  all scripts, framer-motion declared (version in §0)
|-- bun.lock / bunfig.toml        locked deps / bun-test config (preload tests/preload.ts)
|-- next.config.ts                standalone output, strict TS, dev Turbopack memory cap
|                                 (env-gated CC_DEV_TURBOPACK_MEMORY_LIMIT_MB),
|                                 turbopackFileSystemCacheForDev
|-- tsconfig.json                 strict TS, @/* alias, excludes sandbox dirs
|-- eslint.config.mjs             flat ESLint (next + TS), no-explicit-any error
|-- postcss.config.mjs            Tailwind v4 postcss plugin
|-- components.json               shadcn new-york config
|-- playwright.config.ts          e2e: tests/e2e, baseURL 4173, managed webServer
|-- rust-toolchain.toml           pins stable Rust for tauri build
|-- Caddyfile                     sandbox gateway (:81 → :3000, XTransformPort support)
|-- assertion-baseline.json       `!` non-null assertion ratchet pin
|-- coverage-baseline.json        coverage-gate exemption list (472 thin files)
|-- API-KEYS.md                   AI-key philosophy (one key, any provider) — AI-only doc
|-- AGENTS.md                     THE binding rulebook for agents (read before any task)
|-- CLAUDE.md                     points agents at AGENTS.md + the PROJECT-STRUCTURE.md rule
|-- README.md                     dense AI-only app facts — AI-only doc
|-- WIRING-MAP.md                 machine-generated wiring archive (6 GEN blocks, R26)
|-- PROJECT-STRUCTURE.md          THIS file
|-- dev.log / server.log          tee'd dev/start output (gitignored)
|
|-- src/                          ALL application code
|   |-- app/                      layout + THE one page + error boundaries + globals.css
|   |   `-- api/                  131 route.ts doorways (§9.1)
|   |-- components/
|   |   |-- terminal/             115 files: every view, panel, helper you SEE (§7.3)
|   |   `-- ui/                   10 shadcn blocks (§7.4)
|   |-- lib/
|   |   |-- engine/               207 top-level pure-math files + rules/ (22) (§7.5–7.6)
|   |   |-- market-data/          151 fetch→verify→store files (§7.7)
|   |   |-- ai/                   universal.ts — the AI gateway
|   |   |-- code-links/           the app inspecting its own source (4 files)
|   |   |-- export/ reports/ research/   client exports · server PDFs · daily engine
|   |   `-- *.ts                  35 root service files (§7.8)
|   |-- instrumentation.ts        boot: log policy → cleanup → /api/boot-arms after 8s
|   |-- instrumentation-node.ts   unhandledRejection/uncaughtException → app log
|   `-- proxy.ts                  middleware: refuse cross-site /api/* requests
|
|-- prisma/                       schema.prisma (102 models) + seed.ts (honest no-op)
|-- db/                           custom.db (your data, never ships) + schema-template.db
|                                 + logs/ + WAL/SHM sidecars
|-- scripts/                      32 maintenance tools (§7.11)
|-- tests/                        engine 223 · api 120 · lib 183 = 526 test files
|   `-- e2e/                      6 specs + global-setup + helpers + fixtures
|-- public/                       logo.png · logo-64.png · robots.txt · release zip + sha256
|-- src-tauri/                    Windows desktop + Android shells (§7.12)
|-- .github/workflows/            build-windows.yml · build-windows-offline.yml
|-- log/                          session logs (R3; never zipped, never edited)
|
|-- (sandbox-only, NOT app code: .git .next .zscripts skills upload download tool-results)
```

---

## §5 Architecture

**Layers (top → bottom):**

```
YOU  (browser, or the Windows Tauri desktop app)
  |
  v
ONE PAGE: src/app/page.tsx ("use client") — 24 views switched in-place, hash-routed,
          bounded in-session navigation history (cap 100), lazy-loaded views
  |  views/panels: src/components/terminal/ (115) · blocks: src/components/ui/ (10)
  |
  |  fetch("/api/...")          the ONLY way the page gets data
  v
API LAYER: src/app/api/**/route.ts (133 routes, force-dynamic)
  |  every handler: parse → call engine/service → JSON { ok, data } | { ok:false, error }
  v
CALCULATION CORE                DATA LAYER
src/lib/engine/ (235 engines)  src/lib/*.ts services (37) + market-data/ (151)
pure TS math, no React/DB       fetch → verify (R9) → store via Prisma
  |                                |
  `-------------- both reach -------+------> src/lib/db.ts (Prisma singleton, WAL)
                                            |
                                            v
                                     SQLite db/custom.db (102 models)
```

**Mermaid — a stock dossier from click to screen:**

```mermaid
flowchart TB
    subgraph CLIENT["Browser / Tauri webview"]
        PAGE["src/app/page.tsx — the ONE page<br/>(24 views, nav history stack)"]
        SHELL["app-shell.tsx — sidebar + title bar<br/>back button · search · theme"]
        DETAIL["stock-detail-view.tsx (dossier)"]
    end
    subgraph APILAYER["Next.js API — 133 routes"]
        CID["/api/companies/[id]"]
        SCREEN["/api/screen"]
    end
    subgraph CORE["Pure engines (no React, no DB)"]
        ORCH["engine/index.ts buildAnalytics()"]
        ENGS["235 engines: ii-score · saurabh-mukherjea ·<br/>peter-lynch · longterm-ai-engine · dcf · forward-prediction · rules/ …"]
    end
    subgraph DATAL["Data layer"]
        ANA["analytics-service.ts (LRU cache)"]
        DB["db.ts → Prisma"]
        MD["market-data/ fetchers (57 sources)"]
    end
    SQLITE[("db/custom.db — SQLite, 102 models")]
    WEB["Public sites: screener.in · Yahoo · NSE · BSE · AMFI …"]

    SHELL --> PAGE
    PAGE -- "openCompany(id) → pushes history" --> CID
    PAGE -- "POST filters" --> SCREEN
    CID --> ANA
    SCREEN --> ORCH
    ANA --> ORCH
    ORCH --> ENGS
    ANA --> DB
    DB --> SQLITE
    MD -- "http.ts polite fetch + R9 verification" --> WEB
    MD --> SQLITE
    CID -- "StockDetail JSON" --> DETAIL
```

**Lifecycle of a typical user action (open a company dossier):**

1. User clicks a screener row → `page.tsx openCompany(id)` → pushes the current location onto `navHistory` (title-bar Back gains a target) → `setView("detail")`, `setSelectedId(id)`, `pushHash("#/company/<id>")` (browser URL updates, no reload).
2. The `[selectedId]` effect fetches `/api/companies/<id>`; a skeleton dossier shows meanwhile.
3. The route calls `analytics-service.ts` (LRU-cached); on miss it reads the company's stored rows from Prisma and calls `engine/index.ts buildAnalytics()`, which composes ~100 engines into one `StockDetail` payload.
4. Engines are pure functions over plain objects — scores, verdicts, DCF, red flags, each null-honest.
5. JSON returns to the page; `StockDetailView` renders ~37 sections with plain-English explanations; every fetch failure lands in an honest error/empty state.
6. Clicking the title-bar Back button pops `navHistory` and restores the exact previous location (view + params + hash) — bounded depth (cap 100, oldest silently dropped), Alt+← works too.

**Boot sequence (server start):** `src/instrumentation.ts` installs the log policy + console-error tap, cleans retired DB rows, waits 8s, then GETs `/api/boot-arms` → `src/lib/boot-arms.ts` arms all 39 scheduled lanes 500ms apart (continuous sweep, daily research 18:45 IST, trackers, evening passes). `instrumentation-node.ts` catches fatal JS errors into the app log. `db-bootstrap.ts` creates `db/custom.db` from `db/schema-template.db` on first boot.

**Data-in flow (R9 law):** public site → `http.ts` (per-host semaphores, circuit breaker) → a `market-data/<source>.ts` parser → `verification-service.ts` (verify before write; rejects go to `VerificationLog`, never main tables) → Prisma write + `DataSourceFlag` provenance row. `continuous-sweep-service.ts` keeps everything current (60s heartbeat, catch-up chain, 30-min refresh) when the Auto-fetch master switch is on.

**The 39 armed boot lanes (IST schedule):** continuous-sweep (60s heartbeat) · auto-import pilot · daily research 18:45 · order tracker 09:30+19:30 · IPO 20:00 · mutual funds 20:30 · NAV backfill every 20 min · self-heal every 30 min · price-history + deep-history pilots (continuous) · pit-freeze Mon 20:30 · peer-benchmark history Mon 20:00 · index rebalance Mon 20:40 · bulk/block deals 20:15+4h · capex 20:45 · fund managers 21:05 · engine pass 21:00 · segment results Mon 21:15 · concall transcripts 21:15 · rating actions Mon 21:00 · promoter pledge Mon 21:30 · fund scenarios 21:30 · MC outcomes 21:30 · portfolio outcomes 21:45 · subsidiary financials Sun 21:15 · legal Mon 21:50 · regulator data Mon 21:40 · SEBI Mon 22:10 · master evidence 22:00 · index membership Tue 21:00 · official series Wed 21:35 · walk-forward learn monthly 22:30 · WAL checkpoint 02:30 · buyback catch-up boot+3m · AI-config re-materialize boot · live warmup boot · announcement mirror/fund sweeps per slot. (Authoritative source: `src/lib/boot-arms.ts`.)

---

## §6 Features / modules

**Navigation shell (all views).** `src/app/page.tsx` + `app-shell.tsx`: grouped sidebar (7 groups), global company search (Cmd/Ctrl+K), theme toggle (light/dark/system, persisted by next-themes), data-refresh status popover, alerts bell, auto-fetch toggle, settings dialog, first-run tour, external-link handler (opens OS browser via SSRF-guarded `/api/open-external`), sticky footer disclosure. **Title-bar Back button with bounded history** — every navigation pushes the full location (`{view, selectedId, liveTicker, pendingFundId}`) onto a `navHistory` stack capped at 100 entries (oldest silently dropped, memory-safe for extended sessions); Back pops and restores the exact location; disabled when the stack is empty; Alt+← shortcut; label shows the destination ("Back to Watchlist", "Back to Company Dossier — <name>"); the stack self-trims if the browser's own back button already consumed an entry.

**The 24 views** (full wiring per view in §8):

| View | Purpose in one line |
|---|---|
| overview | The whole program on one screen: money, performance, market, attention |
| sankalp | Personal goal plan: corpus ladder, glide path, survival math, truth pack |
| watch | Starred stocks + funds, exit signals, deep-research shelf, PDF reports |
| portfolio | Holdings with theses, FIFO ledger, sales, sizing, decision journal |
| paper | Paper trading with virtual money — same FIFO ledger engine, zero risk |
| research | The daily 18:45 IST research pass: movers, rows, run/queue |
| live | All listed stocks with live prices (quote fallback chain) |
| events | Announcements + corporate actions + rebalances + regulator radar |
| screener | Whole-market filter table + Ask-in-English + advanced rule builder |
| signals | Every strategy's current reads + signal ledger with graded outcomes |
| best | Engine top picks per sector with "why" drilldown |
| compare | Up to 5 companies side-by-side |
| lab | 10-year compounder scenario lab |
| backtest | Strategy backtests 5/7/10y with overfitting honesty (DSR, PBO, trials) |
| predictions | Every prediction vs reality: ledger, scoreboard, honesty audits |
| funds | Mutual funds ranked, holdings, projections, best-funds |
| planner | SIP / goal / growth calculators (client-side math) |
| orders | Order wins 2024–2026 + live flow, revenue impact |
| insider | Promoter/insider SAST trades with quality grades |
| corpIntel | Segments, capex, subsidiaries, deals, ratings, F&O positioning |
| ipo | IPO lifecycle from announcement to listing |
| health | Source health, verification stats, self-heal, math audit, logs |
| detail | The ~37-section company dossier (hash `#/company/<id>`) |
| liveStock | Live single-stock page (hash `#/stock/<TICKER>`) |

**Cross-cutting engines-as-features:** daily research engine (`lib/research/daily-engine.ts`) · prediction accuracy system (ledger + calibration + walk-forward + SPRT monitor) · self-heal (`market-data/self-heal-service.ts`) · AI deep research (`market-data/ai-deep-research.ts`) · backup/restore (`lib/backup-service.ts`) · paper trading (models PaperAccount/PaperOrder) · broker CSV import (Zerodha/Dhan/Groww) · PDF/Excel exports · update-checker (notify-only) in the Tauri shell.

**Edge cases honored app-wide:** missing data → honest empty states (never zeros that look like answers) · rejected data → VerificationLog only · keyless AI → search+regex fallbacks, never a crash · rate-limited sources → circuit breaker + retry lanes · no phone layouts (8 mobile-allowed views get the compact shell).

---

## §7 File-by-file reference

> Conventions: paths relative to root. Every folder's full table follows. The machine-verified import/export/dependents graph for ALL files is queryable at runtime via `/api/code-links` (built by `src/lib/code-links/`); every route's exact `@/lib` deps are tabled in WIRING-MAP.md §2 (regenerated, R26). Purpose lines below were derived by reading each file's code.

### §7.1 `src/app/` — the one page + error boundaries

| File | Purpose / exports / side effects |
|---|---|
| `layout.tsx` | Root layout: Geist fonts, metadata title "CP INvest — Indian Long-Term Equity Research", next-themes ThemeProvider (class, system default), Sonner `<Toaster/>` |
| `page.tsx` | THE ONE page ("use client", ~970 lines). Exports `Home` (default). Holds: `view` (24-value union) · `selectedId`/`liveTicker`/`pendingFundId`/`navHistory` navigation state · screener filters+rows · live-sync polling · research status polling · watchlists · detail loading. Key internals: `parseHash`, `NavLoc`/`sameNavLoc`/`hashForNavLoc`, `pushHash`, `replaceHash`, `pushNavHistory`, `pushCurrent`, `goBack`, `openCompany`, `openResearchTicker`, `openScreenerRow`, `openLiveStock`, `go`, `goPaperTrade`, `openFundFromWatchlist`, `goEngineRegistry`, `askInEnglish`, `backFromDetail`, `backFromLiveStock`, `toggleWatch(Fund)`, `refreshWatchlists`, `forceImport`, trim effect keeping `navHistory` coherent with browser-back. Lazy-imports all 24 views; mounts `AppShell` + `FirstRunTour`. Fetches `/api/meta`, `/api/companies`, `/api/research`, `/api/screen`, `/api/live/sync`, `/api/watchlist` |
| `error.tsx` | Route error boundary: reports to `/api/app-logs`, terminal-styled card, "Reload view" |
| `global-error.tsx` | Root error boundary (own `<html>`): same reporting, full-page reload, "no data was touched" |
| `globals.css` | Tailwind v4 + tw-animate-css; `.dark` class theme; shadcn tokens + custom `term-*` surface ramp; 10–30px type scale; 4px grid; WCAG-documented light/dark values |

### §7.2 `src/app/api/` — 133 route.ts doorways

Full per-route table (methods + purpose + admin gating) is §9.1. Wiring (each route's exact lib imports + test tier) is WIRING-MAP.md §2. House rules: `force-dynamic` (only `/api/engines` is static); errors → `{ ok: false, error }`; body reads via `api-helpers.ts` (bounded); admin routes check `x-admin-token` via `admin-gate.ts`.

### §7.3 `src/components/terminal/` — 115 files

The 24-view union lives in `app-shell.tsx`. Big views follow the split convention: `<name>-view.tsx` + `-view-sections.tsx` + `-view-types.ts` + `-view-helpers.ts`.

| File | Type | What it is / APIs it fetches |
|---|---|---|
| `app-shell.tsx` | SHARED | The frame: grouped sidebar nav, sticky title bar, theme toggle, mobile sheet. Exports `AppShell` (props: view, onNavigate, companies, onOpenCompany, onOpenTicker, liveSync, research, meta, matched, total, onForceImport, watchCount, announcementsToday, dataVersion, currentDetailName, **canGoBack, onGoBack, backLabel**, onAskInEnglish, children), `viewLabel(v)` (NEW — human label for any view), `View` union, `ShellCompanyLite`, `ShellLiveSync`, `ShellResearchStatus`. Title bar order: **Back button** → menu (lg:hidden) → logo → detail chip → global search → AutoFetchToggle → SyncDot → AlertsBell → ThemeToggle → SettingsButton. Keyboard: Cmd/Ctrl+K focus search, **Alt+← = Back**. Persists sidebar collapse to localStorage `cc-sidebar-collapsed` |
| `alerts-bell.tsx` | SHARED | Header bell, severity-colored alerts + browser notifications — `/api/alerts` |
| `analyst-consensus-card.tsx` | PANEL | Analyst targets, recommendations, EPS-revision surprises — `/api/analyst-consensus` |
| `announcements-view.tsx` | PANEL | Sortable category-filtered announcements feed — `/api/announcements` |
| `app-log-panel.tsx` | PANEL | Boot info + app/terminal log viewer + clear-logs — `/api/app-logs`, `/api/logs-clear` |
| `auto-fetch-toggle.tsx` | SHARED | Header master toggle for background sweeps — `/api/settings` |
| `backtest-lab-view.tsx` | VIEW | Strategy backtests on 5/7/10-year windows — `/api/backtest` |
| `best-funds-panel.tsx` | PANEL | "Best funds" podium from deep-studied universe — `/api/mutual-funds/best`; V1.1.67: each pick carries the Halan rulebook fit badge (STRONG FIT/FIT/WATCH/NOT FIT + the score + the cell map tooltip) |
| `best-stocks-view.tsx` | VIEW | Engine's top picks per sector with "why" drilldown — `/api/best-stocks`, `/api/companies/{id}`  V1.1.68: the LtAiCrosscheckCard sits above the finder — the AI best-stock crosscheck over this view's automated ranking |
| `brand-logo.tsx` | SHARED | The CP INvest logo image block (public/logo.png) |
| `charts.tsx` | SHARED | Recharts wrappers: revenue/profit, returns, cashflow, balance sheet, donut |
| `code-links-panel.tsx` | PANEL | Codebase import-graph browser — `/api/code-links` |
| `compare-view.tsx` | VIEW | Compare up to 5 companies side-by-side — `/api/compare` |
| `compounder-lab-view.tsx` | VIEW | 10-year compounding scenario lab — `/api/compounder-lab` |
| `corporate-actions-view.tsx` | PANEL | Dividends/splits/buybacks table with filters — `/api/corporate-actions` |
| `corporate-intel-view.tsx` | VIEW | Six read-only panels (segments, capex, subsidiaries, deals, ratings, F&O) — `/api/corporate-intel` |
| `credit-rating-card.tsx` | PANEL | Latest credit rating + action history — `/api/credit-rating` |
| `csv-import-dialog.tsx` | PANEL | Broker CSV import dialog — `/api/portfolios/import` |
| `daily-briefing-panel.tsx` | PANEL | Stored daily alert digest + regenerate — `/api/alert-digest` |
| `daily-research-view.tsx` | VIEW | Daily 18:45 research pass: movers, rows, run/queue — `/api/research` |
| `dcf-studio.tsx` | PANEL | Editable bear/base/bull DCF calculator — `/api/valuation/dcf` |
| `deep-research-dialog.tsx` | PANEL | AI deep-research dossier runner — `/api/deep-research` (server `ok:false` bodies surface as the error card, never a blank dialog) |
| `dossier-extras.tsx` | SHARED | Dossier header strips (II-score sparkline, Groww, PEAD, context) — `/api/score-history`, `/api/groww`, `/api/stock-context` |
| `event-study-card.tsx` | PANEL | Event-day price-impact study chart — `/api/event-impact` |
| `events-view.tsx` | VIEW | Tabs: announcements, corporate actions, rebalances, regulator radar |
| `explain-section.tsx` | PANEL | Plain-English verdict explanation — `/api/explain` |
| `export-buttons.tsx` | SHARED | PDF/Excel export buttons with toast feedback |
| `external-link-handler.tsx` | HELPER | Global click interceptor: external links → OS browser — `/api/open-external` |
| `factor-scores-panel.tsx` | PANEL | Collapsible dividend/promoter factor score cards |
| `first-run-tour.tsx` | SHARED | 5-step spotlight onboarding tour — `/api/settings` (localStorage `cc-tour-completed`) |
| `freshness-strip.tsx` | SHARED | Per-source freshness chips + sweep mode — `/api/data-freshness`, `/api/settings` |
| `growth-potential-panel.tsx` | PANEL | Evidence-weighted growth score with auditable factors |
| `insider-trades-view.tsx` | VIEW | Promoter/insider trades feed with filters — `/api/insider` |
| `investor-rules-panel.tsx` | PANEL | Lynch/Mukherjea/Greenblatt rule checks + master-score history — `/api/score-history`, `/api/peer-benchmark`; V1.1.68: the master checklist titles carry the two-book canon merge (Lynch 34 checks + 203 principles incl. PLB-01..44; Mukherjea 15 checks + 69 principles incl. SMB-01..23) and the stock dossier's investor-rules block appends the LtAiDeepReadCard |
| `ipo-view.tsx` | VIEW | IPO tracker from announcement to listing — `/api/ipo` |
| `lazy-boundary.tsx` | SHARED | Suspense + error-boundary wrapper for lazy views (chunk-failure "Try again" reloads the view — a cached rejected import never retries in place) |
| `legal-proceedings-card.tsx` | PANEL | NCLT/NCLAT legal proceedings list — `/api/legal-proceedings` |
| `lender-metrics-card.tsx` | PANEL | Bank/NBFC lender health metrics — `/api/lender-metrics` |
| `live-market-view.tsx` | VIEW | Live prices for the whole universe — `/api/live/universe` |
| `live-price-chart.tsx` | SHARED | Lightweight SVG area chart with hover crosshair |
| `live-stock-view.tsx` | VIEW | Single live stock page: chart, ranges, engine reads — `/api/live/stock`, `/api/live/analysis`, `/api/risk` |
| `logs-download-button.tsx` | SHARED | Downloads error/repair/improvement log bundles — `/api/logs-export` |
| `methodology-panel.tsx` | PANEL | The engine registry browser + methodology text — `/api/methodology`, `/api/engines` |
| `momentum-card.tsx` | PANEL | Momentum score card for a dossier |
| `momentum-section.tsx` | PANEL | Momentum + technicals section (dossier) — `/api/risk` |
| `motion-bits.tsx` | SHARED | framer-motion `MotionView` view-transition wrapper + `MotionConfig` |
| `mutual-fund-view.tsx` | VIEW | Funds ranked with tabs + detail — `/api/mutual-funds`, `/api/mutual-funds/{id}` |
| `mutual-fund-view-sections.tsx` | PANEL | Fund detail sections: holdings, projections, risk, scenarios, switch — see §8 funds row |
| `mutual-fund-view-types.ts` | HELPER | Fund view payload types |
| `mutual-fund-view-helpers.ts` | HELPER | Fund formatters, tone maps |
| `nl-screener-view.tsx` | PANEL | Ask-in-English natural-language screening — `/api/nl-screener` |
| `order-book-panel.tsx` | PANEL | Order-book year table for a dossier |
| `order-tracking-view.tsx` | VIEW | Order-win tracker feed — `/api/orders`, `/api/orders/impact`, `/api/event-impact` |
| `outlook-panel.tsx` | PANEL | Prediction outlook (sentiment-anchored) — `/api/prediction/outlook` |
| `overview-view.tsx` | VIEW | The one-screen program summary — `/api/overview`, `/api/goal`, `/api/exit-signals`, `/api/regime-snapshot`, `/api/brain`, `/api/risk/portfolio`, `/api/signals/ledger` |
| `panel-bits.tsx` | SHARED | Date formatter + shared error/empty panel notes |
| `paper-trading-view.tsx` | VIEW | Paper trading terminal (virtual ledger) — `/api/paper-trading` (live-quote fetch request-id-guarded — a slow ticker-A response never prices ticker-B's order ticket) |
| `part2-panels.tsx` | PANEL | Valuation suite: relative valuation, MoS, value ladder, reverse DCF, decomposition, final report |
| `planner-view.tsx` | VIEW | SIP, goal, what-if calculators (client-side math) |
| `portfolio-value-strip.tsx` | PANEL | Portfolio tiles: value, invested, P&L, drawdown — `/api/overview`, `/api/goal`, `/api/risk/portfolio` |
| `portfolio-view-helpers.ts` | HELPER | Holding sort keys, status/tone maps, sizing-cap badges |
| `portfolio-view-sections.tsx` | PANEL | Sizing card, decision journal, add/sell/edit modals, sales ledger, sleeve summary — portfolio API family (§8) |
| `portfolio-view-types.ts` | HELPER | Holdings, portfolios, sizing, journal, sell-preview types |
| `portfolio-view.tsx` | VIEW | Portfolios with holdings, theses, exit signals — `/api/portfolios`, `/api/holdings/{id}`, `/api/exit-signals` |
| `position-sizer-card.tsx` | PANEL | Position-size calculator — `/api/kalman-beta` |
| `prediction-accuracy-helpers.ts` | HELPER | Formatters, chip/tone maps, coin-band notes |
| `prediction-accuracy-panel.tsx` | PANEL | Prediction scoreboard composer — `/api/prediction-accuracy`, `/api/score-evidence` |
| `prediction-accuracy-sections.tsx` | PANEL | Live calls, method league, calibration, honesty audits — `/api/walk-forward` |
| `prediction-accuracy-types.ts` | HELPER | Types for accuracy ledger, league, evidence |
| `prediction-dialog-helpers.ts` | HELPER | Prediction-dialog formatters, tone maps |
| `prediction-dialog-sections.tsx` | PANEL | Band chart, month table, what-you-get, tripwires |
| `prediction-dialog-types.ts` | HELPER | Prediction response, distribution, long-horizon types |
| `prediction-dialog.tsx` | PANEL | 12-month bands vs long horizon; decision logging; fund projections — `/api/prediction`, `/api/decision-journal` |
| `predictions-view.tsx` | VIEW | Every stored prediction vs reality; engine cards — `/api/engines`, `/api/prediction-accuracy` |
| `ranker-panels.tsx` | PANEL | Valuation-stage, ranker, thesis-breakers, compounding-test panels |
| `red-flags-panel.tsx` | PANEL | Accounting/governance red flags sorted by severity |
| `rule-builder-view.tsx` | PANEL | Advanced AND/OR rule-tree screen builder — `/api/custom-screen` |
| `rule-engine-panel.tsx` | PANEL | Rule-engine pass/fail summary with verdict chips |
| `sankalp-view-helpers.ts` | HELPER | Goal formatters, alert copy, constitution parsing |
| `sankalp-view-sections.tsx` | PANEL | Brain card, exit signals, regime, survival math, glide path — `/api/brain`, `/api/exit-signals`, `/api/meta-edge`, `/api/regime-3state` |
| `sankalp-view-types.ts` | HELPER | Goal, regime, survival, truth-archive, diary types |
| `sankalp-view.tsx` | VIEW | Personal goal plan: corpus ladder, glide path, truth pack — `/api/goal`, `/api/monthly-review`, `/api/regime-snapshot`, `/api/survival`, `/api/truth-archive` |
| `scenario-panel.tsx` | PANEL | Editable 3M/6M price scenarios (EPS × P/E) |
| `scorecard.tsx` | PANEL | Generic 0–100 score display with breakdown + confidence |
| `saurabh-mukherjea-panel.tsx` | PANEL | The Mukherjea twin-filter verdict with per-year pass/fail grid — consumes `detail.coffeeCan` |
| `screener-view.tsx` | VIEW | Filter the whole market by numbers — `/api/sector-valuation` (+ rows from page state) |
| `sector-benchmark-panel.tsx` | PANEL | Peer benchmark metrics + history chart — `/api/peer-benchmark`, `/api/peer-benchmark/history` |
| `sentiment-card.tsx` | PANEL | News sentiment read for a ticker — `/api/sentiment` |
| `settings-button.tsx` | SHARED | Header button lazy-loading the settings dialog |
| `settings-dialog-helpers.ts` | HELPER | Provider presets, data-source directory, labels |
| `settings-dialog-sections.tsx` | PANEL | Settings tabs: key guide, auto-fetch, websites, health, improve — `/api/data-sources`, `/api/math-audit`, `/api/verification` |
| `settings-dialog-types.ts` | HELPER | Re-exported settings payload/health types |
| `settings-dialog.tsx` | PANEL | App settings modal: AI key (save resolves+persists the latest model; delete is the two-step type-DELETE flow), data actions, backups, rebuild, self-heal — settings API family (§8) |
| `shareholder-yield-card.tsx` | PANEL | Net shareholder yield: dividends + buybacks − dilution |
| `shareholder-yield-section.tsx` | PANEL | Self-fetching shareholder-yield wrapper — `/api/shareholder-yield` |
| `shareholding-card.tsx` | PANEL | Shareholding pattern (promoter, FII/DII, pledge) — `/api/shareholding` |
| `signals-view.tsx` | VIEW | Every strategy's reads + ledger tab — `/api/brain`, `/api/exit-signals`, `/api/position-sizing`, `/api/signals/ledger`, `/api/shortterm-ai`; the swing cards carry the Minervini stage/52W chips + the per-card AI rulebook deep-read panel (`/api/swing-ai`) + the rulebook-coverage banner; the Short-term tab carries the Greenblatt situations board (stored event flags + value legs per name) + the per-card AI rulebook deep-read panel (V1.1.68: each deep read renders the long-term quality overlay read) + its own coverage banner; the Funds tab carries the Halan money-box board + the best-picks AI validation panel; the Long-term tab carries the Long-Term AI crosscheck card (the best-stock pick over the automated board — V1.1.68) above the sortable long-term board; the ledger badges the SHORT_TERM/MUTUAL_FUND/AI_CONFIRM kinds; V1.1.69: the swing tab's AI confirmation panel runs all FOUR module engines (the all-modules batch + the per-module buttons swing·Minervini / short-term·Greenblatt / long-term·Lynch+Mukherjea / funds·Halan, each row chip-labelled with its module's master) |
| `lt-ai-card.tsx` | PANEL | The Long-Term AI surfaces (V1.1.68): LtAiDeepReadCard (the stock dossier card — the on-demand per-name Lynch+Mukherjea AI rulebook deep read with the confirmation block, the category/filter/valuation reads, the rule-cited findings and the risk flags) + LtAiCrosscheckCard (the signals Long-term tab + the Best Stocks view card — the on-demand best-stock crosscheck over the automated board: the BEST LONG-TERM INVESTMENT banner with the rule-cited bestWhy, the per-candidate STRONG/QUALIFIED/WATCH/AVOID/ABSTAIN table with rule-cited strengths/concerns, and the confirmation over the automated #1) |
| `stock-card.tsx` | PANEL | Final one-screen stock verdict card |
| `stock-detail-view-helpers.ts` | HELPER | Dossier section nav list, labels, tones |
| `stock-detail-view-sections.tsx` | PANEL | Dossier section wrapper, technical/risk panel, estimate history — `/api/risk`, `/api/estimates` |
| `stock-detail-view-types.ts` | HELPER | Analyst estimate-history types |
| `stock-detail-view.tsx` | VIEW | Full ~37-section company dossier with sticky nav; back button labeled via `backLabel` prop (default "Back to screener") |
| `strategy-metrics-panel.tsx` | PANEL | Live vs backtested vs corpus strategy metrics — `/api/signals/ledger`, `/api/backtest`, `/api/truth-archive` |
| `system-health-view.tsx` | VIEW | Source runtime health, walk-forward, math audit, logs — `/api/system-health`, `/api/walk-forward`, `/api/math-audit`, `/api/system-logs` |
| `terminal-table.tsx` | SHARED | Generic sortable paginated expandable table with loading/error/empty states |
| `time-machine-panel.tsx` | PANEL | Replay the screener as of a past fiscal year — `/api/replay` |
| `ui-bits.tsx` | SHARED | Terminal UI atoms: SectionCard, Stat, Badge, filter inputs — `/api/exit-signals` |
| `valuation-panel.tsx` | PANEL | Valuation multiples vs sector medians, intrinsic value, MoS |
| `view-header.tsx` | SHARED | Page header with plain-English line + help popover (props: icon, title, plain, subtitle, help, onMethodology?) |
| `watchlist-view.tsx` | VIEW | Starred stocks and funds + exit signals + reports shelf — `/api/watchlist`, `/api/deep-research`, `/api/reports` |
| `wave-a-panels.tsx` | PANEL | Concalls, fund-manager timeline, index rebalances, regulator radar, trends, short interest, pairs, factor math — `/api/concall-transcripts`, `/api/fund-managers`, `/api/index-rebalances`, `/api/regulator-data`, `/api/google-trends`, `/api/short-interest`, `/api/pairs`, `/api/factor-math` |
| `wave-b-panels.tsx` | PANEL | Factor-exposure X-ray + feature-drift monitor — `/api/factor-exposure`, `/api/feature-drift` |
| `wave-e-panels.tsx` | PANEL | FPI sector flows + RBI official crosscheck — `/api/fpi-sector-flows`, `/api/rbi-official` |
| `wave-f-panels.tsx` | PANEL | Scoring-v2 readout — `/api/scoring-v2` |
| `yearly-table.tsx` | PANEL | Fiscal-year-by-year metrics table for one company |

### §7.4 `src/components/ui/` — 10 shadcn blocks

`collapsible.tsx · dialog.tsx · dropdown-menu.tsx · input.tsx · label.tsx · popover.tsx · sheet.tsx · sonner.tsx · switch.tsx · tabs.tsx`

Only the blocks the terminal imports; the other 38 stock shadcn blocks + the `use-toast`/`use-mobile` hooks are absent (verified zero references). Terminal atoms live in `ui-bits.tsx`/`panel-bits.tsx`; toasts run on sonner via layout.

### §7.5 `src/` root — boot + gate

| File | Purpose |
|---|---|
| `instrumentation.ts` | Runs once at server boot: log policy, console-error tap, cleanup of retired DB rows, (after 8s) fires `/api/boot-arms`; `CP_INVEST_BOOT_ARMS=0` skips |
| `instrumentation-node.ts` | Installs `unhandledRejection`/`uncaughtException` handlers appending to the app log |
| `proxy.ts` | Middleware: refuses cross-site `/api/*` requests (sec-fetch-site/origin vs host, loopback-aware; `same-site` is not in the safe set and loopback origins must be http:// — sibling localhost apps and shared-domain subpages can never drive mutating calls) |

### §7.6 `src/lib/engine/` — 214 top-level files (the math brain) + `rules/` (22)

**How the registry works.** `registry.ts` is the catalog — 235 `EngineSpec` entries (`id, name, category, file, purpose, entryPoints, testFile, auto, ai?, version`) at `ENGINE_REGISTRY_VERSION = "1.0.138"`, pinned by `tests/engine/registry.test.ts` + `tests/lib/engine-refresh.test.ts`. `index.ts` is the orchestrator the API layer calls — exports `buildAnalytics()`, `buildScreenerRow()`, `applyFilters()` and re-exports ~40 entry points. `types.ts` is the shared contract (`CompanyProfile, YearlyFinancials, StockDetail, ScreenerRow, ScreenFilters…`). `masters-canon.ts` is the GENERATED canon of the five masters' rules (1,645 items — never hand-edit; drift gate `tests/engine/masters-canon.test.ts`). `math.ts` is the ONE numeric kernel behind every engine — never write your own CAGR/mean/percentile. Engines never import React or Prisma.

Category census (233): ANALYSIS 156 · TRACKING 33 · SCORING 20 · PIPELINE 11 · FOUNDATION 8 · VALUATION 3 · RULES 2. Input modes: auto 101 · user-input 123 · manual 9 (incl. type-contract 1).

| File | Category | What it computes |
|---|---|---|
| `alert-digest.ts` | TRACKING | Daily briefing: exit-signal changes, alerts, big movers |
| `alerts.ts` | TRACKING | Rule-based watchlist alerts: 52w extremes, drawdowns, score drops, mega orders |
| `allocation-unified.ts` | ANALYSIS | Fuses inverse-vol, correlation-haircut, tail-dependence sizing into one sleeve table |
| `alpha-budget.ts` | ANALYSIS | Grinold's law: achievable IR and edge from IC and breadth |
| `analogue-engine.ts` | ANALYSIS | Historical 5y lookalike windows; base rates |
| `analyst-revision.ts` | ANALYSIS | Net 30-day analyst estimate revisions scored as momentum (0–100) |
| `app-improvement.ts` | PIPELINE | Probes live APIs/tests/fetch coverage; prioritizes self-improvements |
| `backtest-overfitting.ts` | ANALYSIS | Probability of backtest overfitting via CSCV |
| `backtest.ts` | ANALYSIS | Per-entry backtest CAGR, win-rate vs universe median, Indian cost model, trials ledger |
| `band-calibration.ts` | TRACKING | Prediction-driver confidence → one honest annual half-width band |
| `bayesian-updates.ts` | ANALYSIS | Empirical-Bayes/James–Stein shrinkage, posterior updates, model averaging |
| `bear-evidence.ts` | ANALYSIS | Bear panel: short-interest trend, SLB utilization bands, legal stress legs |
| `benford.ts` | SCORING | Leading-digit Benford forensic screen (chi-square + MAD verdicts) |
| `block-deal-tilt.ts` | ANALYSIS | Bulk/block-deal premium + serial-buyer accumulation → bounded tilt |
| `bootstrap-confidence.ts` | ANALYSIS | Seeded percentile-bootstrap confidence intervals |
| `brain-optimizer.ts` | ANALYSIS | Deterministic monthly sleeve weights under constitution caps; grades calls |
| `champion-challenger.ts` | ANALYSIS | Diebold–Mariano + deflated-Sharpe promotion gate for model changes |
| `choppiness.ts` | ANALYSIS | Dreiss Choppiness Index fused with ADX into a swing regime gate |
| `cointegration.ts` | ANALYSIS | Engle–Granger pairs cointegration with ADF critical rails |
| `company-name-guard.ts` | SCORING | Validates reported company names against news-fragment/person-name patterns |
| `comparison.ts` | ANALYSIS | Up to 5 companies side-by-side with stronger-business vs better-price narrative |
| `composite-weight-fit.ts` | SCORING | Fits II/BQ/Compounder pillar weights to realized outcomes; promotion manager |
| `compounder-lab.ts` | ANALYSIS | EPS paths, terminal multiples, dividends-as-cash scenarios + sensitivity grid |
| `compounder-score.ts` | SCORING | Compounder Score over 8 weighted pillars |
| `concall-guidance.ts` | ANALYSIS | Management guidance language → bounded tilt |
| `conformal-prediction.ts` | ANALYSIS | Split-conformal distribution-free prediction half-widths |
| `constitution-guardrails.ts` | ANALYSIS | Portfolio vs owner constitution: caps, cash floor, drawdown ladder |
| `copula-portfolio.ts` | ANALYSIS | Gaussian-copula portfolio simulation, Cholesky, tail dependence |
| `corporate-actions.ts` | TRACKING | Classifies buybacks/bonuses/splits/dividends/rights with impact notes |
| `correlation-cleansing.ts` | ANALYSIS | Ledoit–Wolf shrinkage + Marchenko–Pastur edge |
| `cost-of-debt.ts` | ANALYSIS | Effective interest rate / cost-of-debt from financials |
| `cross-sectional-audit.ts` | ANALYSIS | Audits open predictions vs market anchor for aggregate optimism |
| `cross-sectional-factor.ts` | ANALYSIS | Factor loadings (value/quality/growth/momentum/size), ridge regression |
| `crosscheck-engine.ts` | PIPELINE | Zero-mistakes multi-source crosscheck orchestrator with repairs |
| `custom-filter.ts` | ANALYSIS | User-defined AND/OR/NOT filter trees over precomputed engine values |
| `cycle-normalization.ts` | TRACKING | Today's margins in own-history percentile; through-cycle growth |
| `data-actions-plan.ts` | PIPELINE | Stage/status model for DELETE-ALL and FETCH-ALL controls |
| `data-verification.ts` | PIPELINE | Money-text parsing + multi-source field/quote crosscheck math |
| `dcf.ts` | VALUATION | FCF DCF (industrials), residual-income DCF (lenders), reverse DCF, MoS |
| `decision-journal.ts` | TRACKING | Links decisions to same-day predictions; grades matured decisions |
| `decomposition.ts` | TRACKING | Splits 12m expected return into growth / multiple-change / dividend legs |
| `deflated-sharpe.ts` | ANALYSIS | Deflated Sharpe Ratio correcting best-of-N backtest luck |
| `delivery-analysis.ts` | ANALYSIS | Delivery % vs own history → accumulation/distribution/froth verdict |
| `delta.ts` | TRACKING | Field-level financial-row diffing + deep-research delta merge plans |
| `deployment-scheduler.ts` | ANALYSIS | Spreads fresh capital into weekly deployment tranches |
| `diebold-mariano.ts` | ANALYSIS | Diebold–Mariano predictive-accuracy significance test |
| `dividend-consistency.ts` | SCORING | 10-year dividend discipline: streaks, cuts, payout ratio, yield |
| `drawdown-expectation.ts` | ANALYSIS | Cohort drawdown distribution → expected pain for the median pace |
| `error-taxonomy.ts` | ANALYSIS | Tags matured predictions with failure modes |
| `event-price-impact.ts` | TRACKING | Price realized after orders/insider trades/actions at 7–365d horizons |
| `event-tilt-calibration.ts` | TRACKING | Calibrated median-excess-based event tilts |
| `evt-tails.ts` | ANALYSIS | GPD tail fit, Hill estimator, Cornish–Fisher VaR, expected shortfall |
| `exit-signals.ts` | SCORING | HOLD / HOLD & ACCUMULATE / REVIEW SOON / EXIT REVIEW with conviction + horizon |
| `expectations-gap.ts` | TRACKING | Reverse-DCF implied growth vs consensus → headwind/tailwind label |
| `expected-return-surface.ts` | ANALYSIS | Confidence-weighted blend of fundamental/analyst/momentum views |
| `explain.ts` | ANALYSIS | Plain-English translation of scores, swing signals, stock scope |
| `factor-correlation.ts` | ANALYSIS | Spearman rank correlations, eigen decomposition, factor independence audit |
| `factor-exposure.ts` | ANALYSIS | X-rays rankings for silent sector/size bets; neutralized rank changes |
| `fat-tail-drawdown.ts` | ANALYSIS | Stationary block-bootstrap + EVT-quantile drawdown readings |
| `feature-drift.ts` | ANALYSIS | PSI + CUSUM monitors on input-distribution shifts |
| `final-card.ts` | ANALYSIS | One-screen final stock card assembled from engine outputs |
| `final-report.ts` | ANALYSIS | One-page verdict: scores, valuation, risks, 8-class classification, thesis |
| `formula-audit.ts` | FOUNDATION | Known-answer self-tests for every formula-bearing engine (~1,732 checks; `/api/math-audit`) |
| `forward-prediction.ts` | ANALYSIS | THE 12-month bear/base/bull path from growth/quality/valuation tilts |
| `fpi-flow-tilt.ts` | ANALYSIS | FPI fortnightly net-equity-flow sign persistence → bounded tilt |
| `froth-gauge.ts` | ANALYSIS | Market cycle temperature 0–100 from breadth, concentration, divergence |
| `fund-overlap.ts` | ANALYSIS | Fund↔fund / fund↔holdings overlap: names, weights, concentration |
| `fund-projection.ts` | ANALYSIS | Long-horizon fund projection from every holding's own prediction |
| `fund-recommend.ts` | ANALYSIS | Ranks best funds per category by null-honest composite; V1.1.67: candidates/picks carry halanFit (verdict · score · cells · hardFails — surfaced as a STRONG FIT reason line and a NOT FIT/WATCH caution line), and the slab-ceiling median is the shared export both the engine and the service use |
| `fund-risk-metrics.ts` | ANALYSIS | Fund Sharpe/Sortino/vol/drawdown/beta/capture risk metrics |
| `fund-rolling.ts` | ANALYSIS | Rolling returns, persistence matrix, IDCW payout plan parsing |
| `fund-scenario-mc.ts` | ANALYSIS | Regime-switching Monte Carlo over fund NAV history |
| `fund-style-drift.ts` | ANALYSIS | Manager-change + style-drift watch from style snapshots |
| `fund-switch.ts` | ANALYSIS | Switch-to-better-fund math after exit loads and realized tax |
| `gap-fill.ts` | ANALYSIS | Gap-fill base rates bucketed by size and direction |
| `garch-volatility.ts` | ANALYSIS | GARCH(1,1)/EWMA forecast volatility for prediction bands |
| `goal-error-bars.ts` | ANALYSIS | Shifts goal pace by realized errors for honest P(goal) bounds |
| `goal-fit.ts` | ANALYSIS | Probability a name keeps pace with the goal program |
| `goal-math.ts` | FOUNDATION | THE goal kernel: capital × SIP × step-up × CAGR × horizon math |
| `goal-regime-mc.ts` | ANALYSIS | Bull/sideways/bear regime-switching Monte Carlo for goal probability |
| `google-trends-tilt.ts` | ANALYSIS | Rising-vs-fading search-presence tilt from stored trends |
| `grade-thresholds.ts` | ANALYSIS | Evidence-backed grade boundaries from realized forward returns |
| `granger.ts` | ANALYSIS | Granger-causality F-test gate for macro series leading returns |
| `growth-potential.ts` | SCORING | Growth Potential Score: 12 labelled MEASURED/ESTIMATE/QUALITATIVE factors |
| `hurst-persistence.ts` | ANALYSIS | Hurst exponent + variance-ratio persistence verdict |
| `ii-score.ts` | SCORING | THE Intelligent-Investor defensive strength score (financial strength first, price last) |
| `index-earnings.ts` | ANALYSIS | NIFTY EPS from level÷PE, trend, Fed-model cross-asset comparison |
| `index.ts` | PIPELINE | THE orchestrator: composes engines into analytics payload, screener rows, filters |
| `india-vix.ts` | ANALYSIS | India VIX percentile within own history; CALM→PANIC zones |
| `indian-tax.ts` | ANALYSIS | Versioned Indian LTCG/STCG tax table, tax-lot ledger, harvest plan |
| `industry-hhi.ts` | ANALYSIS | Herfindahl–Hirschman index over industry revenue shares |
| `industry.ts` | FOUNDATION | Canonical sector map and industry adjustment groups |
| `insider-signal-quality.ts` | TRACKING | Grades insider trades by size-vs-mcap, seniority, clustering |
| `insider-tracking.ts` | TRACKING | Insider SAST disclosure parsing + 90-day net pressure score |
| `investor-rules.ts` | SCORING | THE per-master scoreboards + Bayesian long-term consensus (Mukherjea + Lynch + Greenblatt MF) |
| `ipo-tracking.ts` | TRACKING | IPO lifecycle (announced→listed), attractiveness pillars, market stats |
| `isotonic-calibration.ts` | ANALYSIS | PAVA monotone recalibration of forecasts from matured ledger |
| `joel-greenblatt.ts` | ANALYSIS | THE Greenblatt engine: short-term special-situations principles + MEASURED Magic-Formula (earnings yield EBIT/EV, ROC EBIT/(NWC+NFA), G-sec hurdle, screen gates) feeding the long-term consensus |
| `joint-coefficient-fit.ts` | ANALYSIS | Ridge-fits prediction driver coefficients jointly to realized outcomes |
| `kalman-beta.ts` | ANALYSIS | Two-state Kalman filter tracking alpha/beta drift |
| `kalman-consensus.ts` | ANALYSIS | 1-D Kalman smoothing of the analyst-consensus trajectory |
| `long-horizon-projection.ts` | ANALYSIS | EPS × fading exit multiple over 3–20 years with bands |
| `macd-hist-divergence.ts` | ANALYSIS | MACD histogram divergence read at price pivots |
| `macro-event-calendar.ts` | ANALYSIS | Static India MPC/CPI/IIP/GDP event calendar read |
| `manager-effect.ts` | ANALYSIS | Before/after CAGR comparison around fund manager changes |
| `market-breadth.ts` | ANALYSIS | Breadth atlas: advance/decline, 52-week extremes, breadth zones |
| `market-impact-cost.ts` | ANALYSIS | Square-root market impact cost model by ticket size and liquidity |
| `market-regime.ts` | ANALYSIS | FII/DII net flows + G-sec yield level/direction regime read |
| `markov-regime.ts` | ANALYSIS | Two-state Markov transition matrix and expected regime tilt |
| `masters-canon.ts` | FOUNDATION | GENERATED canon of the five masters' rules (1,645 items) — NEVER hand-edit |
| `math.ts` | FOUNDATION | THE one numeric kernel: null-safe CAGR/means/percentiles/band scores + self-audit |
| `measured-move.ts` | ANALYSIS | Swing-leg projection targets cross-checked with Fibonacci confluence |
| `metrics.ts` | FOUNDATION | Per-year ROCE/ROE/ROIC, margins, leverage, working capital (null-honest) |
| `mf-investor-scores.ts` | SCORING | THE Monika Halan fund-hygiene score (her own book's rules only) |
| `mincer-zarnowitz.ts` | ANALYSIS | Mincer–Zarnowitz forecast-bias regression with HAC errors |
| `moat-decay.ts` | ANALYSIS | How fast returns fade: first/last-3yr medians, slope, persistence weights |
| `model-disagreement.ts` | ANALYSIS | Method-dispersion widens a forecast's expected error |
| `momentum-score.ts` | ANALYSIS | 12−1 momentum + RS + 52w-high proximity + volume → 0–100 |
| `monte-carlo-bands.ts` | ANALYSIS | Seeded t-distribution forward-path simulation for return bands |
| `mutual-fund.ts` | TRACKING | Fund ranking, holdings quality linked to stock scores, outlook, AMFI parsing |
| `ohlc-volatility.ts` | ANALYSIS | Parkinson/Garman–Klass/Yang–Zhang range volatility ensemble |
| `order-impact.ts` | ANALYSIS | One order win: timeline, company-before snapshot, bear/base/bull paths |
| `order-tracking.ts` | TRACKING | Market-wide order-win lifecycle tracking + dashboard aggregation |
| `orders.ts` | ANALYSIS | Order-book analysis: size vs company, trajectory, significance bands |
| `ou-mean-reversion.ts` | ANALYSIS | Ornstein–Uhlenbeck fit over yearly P/E; half-life reversion fraction |
| `paper-trading.ts` | ANALYSIS | Paper-trading ledger math: virtual accounts, FIFO lots, P&L |
| `pead-event-risk.ts` | TRACKING | Results-due event risk + SUE drift as prediction effects |
| `pead.ts` | ANALYSIS | Quarterly post-earnings-announcement drift anchored on announcement dates |
| `peer-benchmark-history.ts` | ANALYSIS | Weekly ISO-week drift of sector-benchmark percentile |
| `peter-lynch.ts` | SCORING | THE Lynch six-way category classification + rule checks (34 measured + 203 principles after the V1.1.68 two-book merge — the 44 PLB items ride as never-scored principles) |
| `pillar-evidence.ts` | ANALYSIS | Spearman rank-IC evidence per rule category; autopsy of failed pillars |
| `planner-math.ts` | ANALYSIS | Lumpsum/SIP/fixed-risk calculators from the shared kernel |
| `pooled-score-calibration.ts` | ANALYSIS | Isotonic calibration pooled across stocks with shrinkage |
| `position-sizing.ts` | ANALYSIS | Inverse-volatility position weights with caps and cuts |
| `prediction-accuracy.ts` | ANALYSIS | Self-measurement ledger: hit rates at 3/6/12m, method leagues |
| `prediction-diff.ts` | ANALYSIS | Diffs current vs stored prediction drivers; flags silent changes |
| `probability-calibration.ts` | ANALYSIS | Band-implied P(up) + pooled probability calibration |
| `promoter-behaviour.ts` | SCORING | Promoter actions: holding change, pledge, related-party share (−100…+100) |
| `quality-score.ts` | SCORING | Business Quality Score (0–100) irrespective of today's price |
| `rating-momentum.ts` | ANALYSIS | Rating-action feed → signed, recency-weighted tilt |
| `rebalance-flow.ts` | ANALYSIS | Pre/post event study around index-rebalance effective dates |
| `rebalancing-bonus.ts` | ANALYSIS | Rebalancing / diversification-return bonus arithmetic |
| `rebalancing-policy.ts` | ANALYSIS | ±25%-of-target no-trade band policy + ordering plan |
| `rebuild-plan.ts` | PIPELINE | Protected wipe/rebuild stages for fresh re-fetch |
| `recency-ensemble.ts` | ANALYSIS | Recency + accuracy weighted ensemble over prediction methods |
| `red-flags.ts` | ANALYSIS | 14 risk-pattern detectors; always cites exact numbers |
| `regime-3state.ts` | ANALYSIS | Gaussian HMM three-state (bull/sideways/bear) regime states |
| `regime-conditional-prediction.ts` | ANALYSIS | Per-(factor-family, regime) drift weights and conditional vol |
| `registry.ts` | (meta) | THE catalog: 235 EngineSpec entries + ENGINE_REGISTRY_VERSION "1.0.138" |
| `regulator-tilts.ts` | ANALYSIS | Regulator series (SIAM, NPCI, TRAI…) Granger-gated into sector tilts |
| `relative-valuation.ts` | VALUATION | Multiple vs own 5/10y history and vs sector peers |
| `residual-momentum.ts` | SCORING | Residual momentum after stripping market beta |
| `risk-analytics.ts` | ANALYSIS | Volatility, drawdown, Sharpe/Sortino, beta, RSI, SMAs from tracked closes |
| `robust-statistics.ts` | ANALYSIS | MAD, Huber, Tukey, trimmed/winsorized robust estimators |
| `rs-line.ts` | ANALYSIS | Stock÷NIFTY RS line verdicts incl. new-high confirmation |
| `saurabh-mukherjea.ts` | SCORING | THE Mukherjea engine: consistent compounding + max-entry-PE solver + the merged twin-filter kernel `saurabhMukherjeaTest` (15 checks + 69 principles after the V1.1.68 two-book merge — the 23 SMB items ride as never-scored principles) |
| `scenarios.ts` | ANALYSIS | Price analysis + 3/6-month bear/base/bull model scenarios |
| `score-changelog.ts` | TRACKING | Records every ≥5-point score move with reason |
| `score-confidence.ts` | ANALYSIS | Half-width trust interval from missingness/staleness |
| `score-ensemble.ts` | SCORING | Precision-weighted blend of II/BQ/Compounder by data coverage |
| `score-history.ts` | TRACKING | Daily score snapshots → direction, delta, streaks, sparklines |
| `score-ic-spreads.ts` | ANALYSIS | Do higher scores earn higher forward returns? IC evidence |
| `score-risk-overlay.ts` | SCORING | Prices crowding, beta, size into a risk overlay on scores |
| `scoring-honesty.ts` | SCORING | Fatal-flaw caps, forensic trinity, panel-relative confidence grades |
| `seasonality.ts` | ANALYSIS | Month-by-month seasonality atlas with FDR control |
| `sector-benchmark.ts` | ANALYSIS | Company vs same-sector peers, metric by metric |
| `sector-relative-score.ts` | SCORING | Percentile-rank scores relative to own sector |
| `sector-size-anchor.ts` | ANALYSIS | Yearly score re-anchoring centered on the sector-size cohort |
| `sector-valuation.ts` | ANALYSIS | Median PE/PB per sector per fiscal year |
| `segment-growth.ts` | ANALYSIS | Per-segment revenue CAGR + OPM trend quality inputs |
| `self-heal.ts` | PIPELINE | Classifies problems, scores health, plans heal actions |
| `self-learning-weights.ts` | ANALYSIS | Learns factor-tilt weights from the matured prediction ledger |
| `sensitivity.ts` | ANALYSIS | Tornado/elasticity ranking of ±1σ driver perturbations |
| `shareholder-yield.ts` | ANALYSIS | Dividend + buyback − dilution as one shareholder-yield number |
| `signal-decay.ts` | ANALYSIS | Measures each fast factor's half-life from agreement rates |
| `signal-statistics.ts` | SCORING | Newey–West t-stats, effective sample size, BH FDR, binomial tests |
| `skill-score.ts` | ANALYSIS | Brier/direction skill composite + Grinold fundamental-law panel |
| `sprt-monitor.ts` | ANALYSIS | Wald sequential-probability-ratio league-health monitor |
| `stacked-ensemble.ts` | ANALYSIS | Non-negative-least-squares method stacking from realized records |
| `subsidiary-stress.ts` | ANALYSIS | Standalone-vs-consolidated differencing for hidden subsidiary losses |
| `sue-engine.ts` | ANALYSIS | Standardized unexpected earnings vs pre-announcement consensus |
| `supertrend.ts` | ANALYSIS | Supertrend ATR trailing-stop trend engine |
| `survival-math.ts` | ANALYSIS | Drawdown/recovery arithmetic + constitution trim ladder |
| `swing-backtest.ts` | ANALYSIS | Backtests swing setups with stops/targets on stored bars |
| `swing-board.ts` | ANALYSIS | THE board assembly: liquid universe, weekly confluence columns, chips, heat |
| `swing-exits.ts` | ANALYSIS | Chandelier, time-stop, hard-loss-stop mechanical exits |
| `swing-patterns.ts` | ANALYSIS | THE Minervini Trend Template + swing detectors on stored bars — re-pinned to the merged two-book canon (532 SW items; MINERVINI_DOC_RULE_COUNT 597) |
| `swing-minervini-rules.ts` | ANALYSIS | NEW 2026-12-05: the two-book rule families the bars can measure that the 95-item slice lacked — minerviniStageAnalysis (4-stage cycle + 6-point transition checklist), minerviniFiftyTwoWeekProximity (striking-distance tiers), minerviniMarketTimingGate (rally-confirmation volume + 200-DMA + leaders context), minerviniSellRuleChecklist (70% up-day extension, largest up day, widest spread), minerviniVelocityMath (expectancy · payoff · loss-recovery · optimal ratios · compounding ladder) |
| `swing-ai-engine.ts` | ANALYSIS | NEW 2026-12-05: the Minervini AI judgment layer — the full 532-item canon classified into 7 families (44 code-measured vs 488 AI-judgment), the byte-stable rulebook prompt (R21), the pinned-JSON parser (invented rule ids dropped) and runSwingAiDeepRead (12h per-name cache, honest degraded verdict without a key); exports the shared extractJson helper; V1.1.66: the input carries `automatedSignal` (swing-board or exit-signals verdict) and the verdict carries the mandatory confirmation object (see ai-signal-confirmation.ts) |
| `ai-signal-confirmation.ts` | ANALYSIS | NEW 2026-12-05 (V1.1.66): the shared confirmation contract over every automated signal — the automated_signal prompt block, the pinned confirmation output fragment (CONFIRM/UPGRADE/DOWNGRADE/REJECT/ABSTAIN + finalSignal within the module set + the mandatory reason + rule ids), the validating parser, the tone/label/ledger-note helpers; V1.1.69: consumed by ALL FOUR AI rulebook engines (swing/shortterm/longterm/mutual-fund), /api/ai-confirmations (the all-module board + batch) and the signals view |
| `shortterm-greenblatt-rules.ts` | ANALYSIS | NEW 2026-12-05 (V1.1.65): the deterministic Greenblatt short-term signal engine — greenblattStValueLegs (EY EBIT÷EV vs the 6%/live-G-sec hurdle [GB-218 · GB-003] · ROC vs the 15% anchor [GB-217] · the combined rank [GB-219] · FCF yield [GB-220] · the MF proxy screen ROA≥25%/P/E>5 [GB-175 · GB-179] · the statistical-bargain P/B+P/CF legs [GB-241] · the ₹5,000 Cr institutional-radar gate [GB-010] · the financial/utility exclusion [GB-177]), greenblattStEventScreen (rights [GB-057] · buyback + tendered share [GB-099] · demerger [GB-016] · divestment [GB-096] · delisting [GB-080] · the 3+-buy insider cluster [GB-026] · the recent-IPO partial-spinoff entry [GB-049] over the stored CorporateActionRow/SastTrade/IpoEvent rows), greenblattStSignal (CANDIDATE/WATCH/NONE/ABSTAINS), rankGreenblattStCandidates (the situations board), greenblattStRulesSelfTest (16 checks) + GREENBLATT_ST_STRUCTURE_RULES (the 21-id measured-coverage map the AI engine consumes) |
| `shortterm-ai-engine.ts` | ANALYSIS | The Greenblatt AI judgment layer — the full 366-item ST canon classified into 10 families (21 code-measured vs 345 AI-judgment), the byte-stable rulebook prompt (R21), the pinned-JSON parser (invented + LT rule ids dropped; situationClassification · marginOfSafetyRead · insiderRead fields) and runShortTermAiDeepRead (12h per-name cache, honest degraded verdict without a key — the deterministic engines keep running); V1.1.66: the input carries `automatedSignal` (the deterministic ST signal) and the verdict carries the mandatory confirmation object (finalSignal confined to BUY/WATCH/NONE); V1.1.68: the input carries `longTermNote` (the long-term quality overlay — the LT engines' readings ride every ST deep read) and the verdict carries `longTermQualityRead` (LT red flags/gates temper ST BUYs per the contract) |
| `lt-books-canon.ts` | FOUNDATION | The two-book Lynch + Mukherjea knowledge-base merge with the complete crosscheck ledger: LYNCH_BOOKS_CANON 44 items (PLB-01..44 — the overseas rule, the opera/rearview/autobahn principles, the pick-a-good-fund and bond-yield-switch rules, pent-up demand units, the New Horizons gauge, dollar-cost averaging, the wish list, the year-end review, the minutes-only annual-report drill, art+science+legwork, the Texas-Air/falling-knife/envy/margin mistakes, all twelve silliest sayings, the five fund tactics, the four market-psychology rules and the book's six own checklists) + MUKHERJEA_BOOKS_CANON 23 items (SMB-01..23 — the Kirby origin, the eight first-among-equals companies, the loss-aversion break-even, the debt-fund credit-quality rule, working capital days, the Marico pricing-power and de-commoditization plays, the bank-picking playbook, the Buffett four criteria, the hold-quality philosophy, the goliath-attack rule, the three-step financial-planning tool, the product and stock red-flag lists, the quality-lags-only-in-melt-ups rule and the eight company case studies) + LT_BOOKS_CROSSCHECK (the 329-entry audit ledger: 243 confirmed-existing · 84 added-new · 2 mapped-illustration — every measured threshold verified against the books, nothing needed fixing) + ltBooksCrosscheckStats; consumed by peter-lynch.ts / saurabh-mukherjea.ts (principles) and longterm-ai-engine.ts (the AI rulebook) |
| `longterm-ai-engine.ts` | ANALYSIS | The Long-Term AI Rulebook Engine — the Lynch + Mukherjea judgment layer over the COMPLETE two-master rulebook (320 items: the 193 Lynch + 60 Mukherjea AI_Structured slices + the 67-item two-book merge, across 14 families; 48 items code-measured — the 34 Lynch checks + the 14 distinct Mukherjea cites — vs 272 AI-judgment, longTermRulebookStats); MODE 1 the per-name deep read (buildLongTermAiMessages: the byte-stable rulebook + the deterministic readings — Lynch score/category, the twin filter, the masters consensus, the ranker, compounder + defensive strength, gates, red flags, the valuation stage, the rule-report verdicts — plus the stored fundamentals; parseLongTermAiResponse drops invented and wrong-canon rule ids, requires BOTH masters cited, returns lynchCategoryRead · mukherjeaFilterRead · valuationRead · 8-20 rule-cited findings · the mandatory confirmation of the automated long-term signal); MODE 2 the best-stock crosscheck (runLongTermAiBestPick: the automated best-stocks board with every master score + twin-filter status + gates + flags goes to the AI with the full rulebook; parseLongTermAiBestPick returns bestTicker + bestWhy (why this stock is the single best long-term investment, rule-cited) + the per-candidate STRONG/QUALIFIED/WATCH/AVOID/ABSTAIN table + the confirmation over the automated #1 — a gated or flagged #1 is never rubber-stamped); 12h caches, honest degrade without a key, BUY/WATCH reads persist as ledger kind INVEST via the route |
| `mutual-fund-halan-rules.ts` | ANALYSIS | NEW 2026-12-05 (V1.1.67): the deterministic Halan money-box engine — the buy-form legs (direct plan [MH-163 · MFI-012] · growth option [MH-164 · MFI-010] · open-ended structure [MH-162 · MFI-009], all hard), the TER-slab blended cost ceiling [MH-182 · MFI-022] + the index-fund ≤0.2% excellent band, the five-leg index funnel (bellwether Sensex/Nifty 50 [MH-252] · index fund not ETF [MH-251] · AUM ≥₹500 Cr [MH-253] · TE ≤0.10% [MH-253 · F-017]), the debt Risk-o-Meter 1-2 band [MH-208 · MFI-031] (hard), the 5-year track record [MH-247 · MFI-060], the 3y/5y consistency windows vs the category medians [MH-240 · MFI-054], the 1-year bad-year detector [MH-250 · MFI-055], the ~25-holding diversification bar [MH-114 · MFI-003], the exit-load note [MH-186] · benchmark-on-file [MH-197] · SIP XIRR [MH-166] · churn proxy [MH-296] reads, the sectoral/thematic core-portfolio gate [MH-142 · MFI-096] (hard) and the equity-category usefulness map [MH-143 · MH-237] — combined into the four-cell money-box fit map (EMERGENCY [MH-026 · MH-027 · MH-269] · NEAR ≤3y [MH-270] · MEDIUM 3-7y [MH-271] · LONG 7y+ [MH-272 · MH-209]) and the STRONG FIT/FIT/WATCH/NOT FIT/ABSTAINS verdict; halanMfRulesSelfTest (17 checks) + HALAN_MF_STRUCTURE_RULES (the 49-id measured-coverage map the AI engine consumes) |
| `mutual-fund-ai-engine.ts` | ANALYSIS | NEW 2026-12-05 (V1.1.67): the Halan AI judgment layer — the full 485-item MF canon classified into 10 families (49 code-measured vs 436 AI-judgment), the byte-stable rulebook prompt (R21), the pinned-JSON parser (invented + wrong-canon rule ids dropped; cellFitRead · costRead · riskRead fields) and runMutualFundAiDeepRead (12h per-scheme cache, honest degraded verdict without a key — the deterministic engines keep running); the input carries `automatedSignal` (the Halan fit verdict, or the best-funds podium place in the validateBest leg) and the verdict carries the mandatory confirmation object (finalSignal confined to BUY/WATCH/NONE)
| `swing-setup.ts` | ANALYSIS | RSI/ATR swing setup detector with entry/stop risk geometry |
| `swing-timing.ts` | ANALYSIS | RSI-2 composite, anchored VWAP, earnings-gap entry timing |
| `technical-analysis.ts` | ANALYSIS | SMA/RSI/MACD/stochastic/Bollinger/ATR readout with condition text |
| `thesis-review.ts` | ANALYSIS | Fundamentals re-checked vs written thesis |
| `thesis-survival.ts` | ANALYSIS | Kaplan–Meier survival curves over investment theses |
| `timeseries-metrics.ts` | ANALYSIS | Flow-adjusted (SIP-mixed) returns + time-series risk for goal corpus |
| `trade-cost.ts` | ANALYSIS | Indian D14 round-trip cost model breakdown + CAGR drag |
| `tri-backtest.ts` | ANALYSIS | Total-return benchmark comparison with dividend reinvestment |
| `triple-barrier.ts` | ANALYSIS | Triple-barrier labels (+1/−1/0) for learned weights |
| `truth-archive.ts` | ANALYSIS | Archive era labels, PIT attrition, delisting ledger |
| `types.ts` | FOUNDATION | THE shared type contract (CompanyProfile, YearlyFinancials, StockDetail…) |
| `valuation-tranches.ts` | ANALYSIS | SIP tranche scaling by NIFTY valuation percentile |
| `valuation.ts` | VALUATION | Industry-adjusted multiples + intrinsic value with margin of safety |
| `volume-flow.ts` | ANALYSIS | OBV trend/divergence + Chaikin money flow confirmation |
| `volume-profile.ts` | ANALYSIS | Volume-at-price POC + 70% value area |
| `walk-forward-backfill.ts` | ANALYSIS | Purged/embargoed walk-forward month planning |
| `weekly-resample.ts` | ANALYSIS | Daily→ISO-week resampling + weekly SMA/RSI confluence |
| `yearly-anchor.ts` | RULES | Yearly median ± K·MAD re-anchoring of score bands |

**`engine/rules/` — 22 files (the rule pipeline).** Pipeline: `facts.ts` + `helpers.ts` + `config.ts` (shared inputs) → category rule-check modules (A–K + sector packs + standalone assessments) → `index.ts` (`buildRuleReport`) → `ranker.ts` (`buildRanker`).

| File | What it does |
|---|---|
| `facts.ts` | Builds the shared RuleFacts object from profile/financials/sector/consensus/lender inputs |
| `helpers.ts` | RuleSpec/numericRule builders, formatters, tally helper |
| `config.ts` | Rule-engine version (2.6.0), default thresholds, all 11 category configs |
| `saurabh-mukherjea-rules.ts` | Mukherjea twin-filter rule rows (category A) from the saurabhMukherjeaTest result; exports `saurabhMukherjeaTwinFilterRules`/`saurabhMukherjeaTwinFilterGroup` |
| `compounder-rules.ts` | Consistent-compounder rule rows under the Saurabh Mukherjea Compounder profile |
| `financial-strength.ts` | Category B: leverage, coverage, liquidity |
| `earnings-quality.ts` | Category C: accruals, CFO-vs-PAT, profit honesty |
| `growth.ts` | Category D: revenue/EPS streaks and consistency |
| `profitability.ts` | Category E: ROCE/ROIC/margins vs thresholds |
| `cash-flow.ts` | Category F: FCF disclosure, payout, cash conversion |
| `management.ts` | Category G: promoter holding/pledge/remuneration |
| `competitive-advantage.ts` | Category H: gross-margin norms, trend, HHI-tip evidence |
| `valuation.ts` | Category I: PE/PB vs sector and own history |
| `margin-of-safety-rules.ts` | Category J: from DCF MoS facts |
| `risk-rules.ts` | Category K: red-risk conditions |
| `hard-gates.ts` | Hard disqualifying gates (accounting/governance) |
| `thesis-breakers.ts` | What numbers would kill the thesis |
| `valuation-stage.ts` | Valuation-stage assessment from MoS + reverse-DCF growth gap |
| `compounding-test.ts` | EPS/revenue CAGR × terminal-PE grid vs today's price |
| `sector-rules.ts` | Bank/NBFC/insurance/manufacturing/IT/consumer sector packs |
| `index.ts` | `buildRuleReport`: composes all category groups into the versioned RuleReport |
| `ranker.ts` | `buildRanker`: aggregates rule categories into pillars/score |

### §7.7 `src/lib/market-data/` — 151 files (the data pipelines)

**Architecture.** Every network call goes through `http.ts` (per-host semaphores, circuit breaker, browser UA) and lands in `cache.ts` (TTL cache + in-flight dedupe, ~500MB). `source-registry.ts` plans which source fills which missing field and persists `DataSourceFlag` rows; `source-priority.ts` grades chains; `data-source-directory.ts` documents all 57 sources. `verification-service.ts` enforces R9. `continuous-sweep-service.ts` is the 60s-heartbeat coordinator. `slot-scheduler.ts` runs the IST daily/weekly tracker slots.

| File | What it fetches / does |
|---|---|
| `http.ts` | Polite fetch layer: per-host semaphore, circuit breaker, UA headers, bounded reads |
| `cache.ts` | In-process TTL cache (60k entries, ~500MB) with dedupe + stale-serve |
| `source-registry.ts` | MF/stock source catalog + field-level fetch planner + DataSourceFlag rows |
| `source-priority.ts` | Domain source chains, live HTTP probe grades, priority rules |
| `data-source-directory.ts` | The 57-source directory (16 LIVE-FETCH, 24 SEARCH-ANGLE, 17 AI-SOURCED) |
| `verification-service.ts` | R9 gate: VerificationLog verdicts (VERIFIED/PARTIAL/REJECTED), stats, pruning |
| `continuous-sweep-service.ts` | Coordinator heartbeat: data-currency probe, catch-up + 30-min refresh |
| `slot-scheduler.ts` | Generic IST daily/weekly slot scheduler for trackers |
| `data-actions-service.ts` | FETCH-ALL 14-stage orchestrator, DELETE-ALL wipe, status persistence |
| `fetch-circle.ts` | The fetch-rotation circle: ordered leg sequencing for sweeps |
| `universe-circle.ts` | Universe rotation circle: which company batch is due next |
| `warmup-gate.ts` | Blocks auto-fetch after DELETE ALL until manual FETCH ALL |
| `problem-log.ts` | ProblemLog/HealAction DB writer for fetch/engine problems |
| `persist-dedupe.ts` | Shared company/date/title dedupe-then-createMany helper |
| `payload-chunk.ts` | Chunks search-hit candidates under the LLM payload budget |
| `csv-line.ts` | Quote-aware CSV line splitter used by NSE/BSE parsers |
| `nse-csv-dates.ts` | Parses NSE DD-MON-YYYY CSV dates into ISO keys |
| `official-parse-helpers.ts` | HTTP + entity-decode/visible-text/XLS-grid helpers for gov sites (astral entities decode via codePoint; month+year pairs come from ONE text span) |
| `regulator-series-writer.ts` | Validates and upserts RegulatorSeries rows |
| `company-resolver.ts` | Fuzzy-matches company names to listed tickers |
| `holding-dedupe.ts` | Dedupes fund-holding rows by normalized stock name |
| `quote-fallback.ts` | Reliable quote chain: Yahoo → TradingView → Google (12-symbol waves) |
| `quote-refresh-gate.ts` | Merge policy for fresh quotes vs stored values |
| `wal-checkpoint.ts` | SQLite WAL checkpoint (TRUNCATE) daily ~02:30 IST |
| `history-backfill.ts` | Month-bucket backfill planner shared by event trackers |
| `history-cap.ts` | The rolling 12-year window: cutoff helpers + `pruneHistoryOlderThanCap` (28 market-history tables, 12h cooldown; user records never pruned) |
| `universe.ts` | Universe builder: Tickertape+curated+DB merge, Yahoo enrichment, LiveStock persistence |
| `universe-part1.ts` / `part2.ts` / `part3.ts` | Curated static universe (banks/financials · industrials/durables/shipping · defence/electronics/PSUs) |
| `screener.ts` | Screener.in company pages: ratios, financial tables, shareholding, schedules |
| `live-fundamentals.ts` | Maps parsed screener.in tables into yearly financials + quarterly series |
| `live-import.ts` | Fundamentals import: screener.in primary + Yahoo NULL-fill, crosschecked |
| `live-stock.ts` | Live stock dossier from Yahoo + screener + intelligence, 2-of-3 crosscheck |
| `yahoo.ts` | Yahoo Finance client: crumb/cookie session, batch quotes, chart history |
| `yahoo-screener.ts` | All listed companies incl. SME with quotes from Yahoo screener pages |
| `tradingview.ts` | Batch quotes from TradingView scanner (NSE+BSE fallback tier) |
| `tickertape.ts` | Tickertape universe directory, batch quotes, search API |
| `groww.ts` | Stock profile, analyst ratings, peers from Groww pages |
| `google-finance.ts` | Per-symbol quote scrape from Google Finance (last-resort tier) |
| `google-news-rss.ts` | Company/query news from Google News RSS |
| `google-trends.ts` | Daily India trending-searches RSS |
| `moneycontrol-news.ts` | Breaking/latest business news from Moneycontrol RSS |
| `pib-news.ts` | English-only PIB (Press Information Bureau) RSS |
| `valuepickr.ts` | ValuePickr forum threads via Discourse search API |
| `intelligence.ts` | Company intelligence dossier (orders, plans, outlook) via AI search |
| `ai-deep-research.ts` | AI web-search + LLM deep-research dossiers, verification-gated (lender-lane attribution reads "the search-result set" — never hit #1's URL) |
| `sentiment.ts` | Lexicon + LLM sentiment scoring of stored news |
| `quarterly-results.ts` | Quarterly revenue/PAT from screener.in tables (PEAD inputs) |
| `quarterly-balancesheet.ts` | Quarterly balance-sheet rows from screener.in |
| `quarterly-estimate.ts` | Freezes quarter-start consensus snapshots for accuracy scoring |
| `deep-history.ts` | 27-year fundamentals backfill from Yahoo (create-only) |
| `price-backfill.ts` | 5-year price-history backfill from Yahoo (benchmark first) |
| `price-history-tracker.ts` | Records today's sanity-gated closes into StockPricePoint (10-min) |
| `dividend-history.ts` | 5-year dividend events per ticker from Yahoo chart |
| `analyst-estimates.ts` | Analyst consensus from Yahoo quoteSummary + AI fill (50/sweep; EPS-revision counts read both Yahoo casings `upLast7days`/`upLast7Days`) |
| `earnings-dates.ts` | Upcoming earnings from board-meeting announcements; PEAD linking |
| `benchmark-index.ts` | NIFTY 50 (^NSEI) 5y daily closes from Yahoo |
| `benchmark-broader.ts` | Next-50/Midcap-150/Smallcap-250 TRI proxies from Yahoo ETFs |
| `breadth-compute.ts` | Market-breadth atlas (% above 20DMA, 52w highs) from stored prices |
| `benchmark-tri.ts` | Materializes NIFTY 50 TRI from NIFTYBEES adjusted closes |
| `size-class-benchmark.ts` | Maps market cap to large/mid/small-cap benchmark TRI symbol |
| `sector-index-levels.ts` | NSE sector-index daily closes from archives CSV |
| `sector-benchmark-compute.ts` | Sector peer medians (ROE, ROCE, margins) for the whole universe |
| `sector-valuation-service.ts` | Computes/stores sector valuation aggregates per FY |
| `index-membership.ts` | NIFTY constituent CSVs from NSE archives |
| `index-valuation.ts` | Current NIFTY PE/PB/DY via AI search, band-verified |
| `index-valuation-history.ts` | 15-year NIFTY PE/PB/DY history from niftyindices.com |
| `index-rebalance-tracker.ts` | Diffs weekly index membership into add/remove events |
| `bhavcopy-archive.ts` | Full NSE bhavcopy archive CSVs + delisted ledger |
| `bhavcopy-delivery.ts` | NSE delivery-percentage bhavcopy per trading day |
| `bhavcopy-fo.ts` | NSE F&O bhavcopy ZIP CSVs (futures kept, options skipped) |
| `bhavcopy-slb.ts` | NSE stock-lending/borrowing daily CSV |
| `bse-bhavcopy.ts` | BSE equity bhavcopy CSVs into price points |
| `bse-delivery.ts` | BSE gross per-scrip delivery ZIP |
| `nse-corp-actions.ts` | NSE corporate-actions CSV parse (purpose, ex/record dates, dividends; "Rs 1,250" stays 1250 — Indian grouping is never read as a decimal point) |
| `bse-corp-calendar.ts` | Corporate-action calendar from BSE API (45-day window) |
| `bse-deterministic-lanes.ts` | Direct BSE SAST + credit-rating page parses |
| `bse-xbrl-results.ts` | BSE results-filing announcements mirrored |
| `exchange-feeds.ts` | BSE announcements feed (NSE leg Akamai-blocked, honest fallback) |
| `announcement-mirror.ts` | Dedupe-inserts announcements into the Announcement table |
| `board-meetings.ts` | Board-meeting dates/purposes from BSE (45-day window) |
| `order-tracker.ts` | Order wins/completions from BSE feed + AI (09:30+19:30 slots) |
| `insider-tracker.ts` | Promoter/insider SAST-PIT trades via BSE feed + AI (18:45 slot) |
| `corporate-actions-tracker.ts` | Buybacks/dividends/splits via BSE feed + AI (18:45 + 3y backfill) |
| `ipo-tracker.ts` | IPO events from BSE feed + Google News + AI (20:00 slot) |
| `bulk-block-deals.ts` | NSE+BSE bulk/block deal registers (20:15 slot) |
| `froth-compute.ts` | Market froth gauge (new highs/lows, smallcap-vs-NIFTY spread) from stored prices |
| `fund-manager-tracker.ts` | Diffs fund-manager lists across NAV updates (21:05 slot) |
| `mutual-fund-tracker.ts` | AMFI master/NAV import + multi-source fund deep sweep |
| `mf-sources.ts` | Structured MF adapters: Groww, Tickertape, ET, Advisorkhoj, Paisabazaar |
| `groww-funds.ts` | MF scheme facts (AUM, returns, expense, holdings) from Groww |
| `mfapi.ts` | Full NAV history per AMFI scheme code from api.mfapi.in |
| `mf-nav-backfill.ts` | Fills missing NAV dates from MFAPI, 0.5% cross-verified |
| `mf-dividend-history.ts` | Fund IDCW/dividend history from AMFI/Groww/MFAPI |
| `fund-terms.ts` | Fund exit-load terms via AI search, sanity-gated |
| `fund-scenario-service.ts` | Monte-Carlo fund outcomes (21:30 slot) |
| `credit-ratings.ts` | Rating actions (CRISIL/ICRA/CARE/IndiaRatings) via AI + BSE |
| `rating-actions.ts` | Credit-rating actions from Trendlyne (Mon 21:00) |
| `promoter-pledge.ts` | Promoter pledge % from Trendlyne + NSE (Mon 21:30) |
| `legal-proceedings.ts` | NCLT/NCLAT orders from IBBI + SAT matched to listed parties |
| `sebi-orders.ts` | SEBI enforcement/SAT/settlement orders (22:10 slot) |
| `surveillance.ts` | NSE ASM/GSM surveillance lists |
| `fno-ban-list.ts` | F&O ban-list securities from NSE |
| `nse-short-selling.ts` | Daily short-selling disclosures from NSE |
| `participant-oi.ts` | Participant-wise OI CSV (client/FII/DII/pro) |
| `options-oi.ts` | NIFTY option-chain OI/PCR from Yahoo v7 |
| `capex-projects.ts` | Capex/expansion projects from BSE feed + AI |
| `segment-results.ts` | Quarterly segment revenue/PAT/OPM from Trendlyne (Mon 21:15) |
| `subsidiary-financials.ts` | Subsidiary financials from stored dossiers via AI (Sun 21:15) |
| `concall-transcripts.ts` | Concall transcripts from AlphaStreet/ResearchBytes/Trendlyne/BSE + LLM (21:15) |
| `lender-metrics.ts` | Bank/NBFC/insurer metrics (NIM, CASA, CRAR) sanity-banded AI (fraction-proof band floors — a 0.042 decimal never lands as "NIM 4.2%"; quarter labels match whole month words) |
| `fpi-sector-flows.ts` | Fortnightly FPI sector flows from NSDL reports |
| `market-flow.ts` | Daily FII/DII cash-market flows from Moneycontrol |
| `market-indicators.ts` | Macro sweep: G-sec, repo, CPI, IIP, Brent, USDINR, US10Y, SPX, gold |
| `gsec-curve.ts` | G-sec yield curve from CCIL + TradingEconomics fallback |
| `rbi-official.ts` | Official repo/SDF/MSF/bank rates from RBI + CCIL crosscheck |
| `amfi-flows.ts` | Monthly SIP book/net-inflow from AMFI XLS |
| `npci-upi.ts` | Monthly UPI volumes from NPCI XLS |
| `trai-subs.ts` | Wireless/broadband subscriber counts from TRAI |
| `siam-sales.ts` | Monthly vehicle dispatches from SIAM |
| `cea-power.ts` | Daily all-India power demand (MU) from CEA |
| `imd-monsoon.ts` | Weekly regional monsoon rainfall from IMD |
| `ppac-fuel.ts` | Petrol/diesel metro prices from PPAC |
| `gst-eway-stats.ts` | Monthly e-way bill counts from GST pages |
| `depository-stats.ts` | NSDL/CDSL monthly demat-account counts |
| `usfda-approvals.ts` | US FDA drug approvals with Indian applicants (openFDA) |
| `fda-recalls.ts` | India-related US FDA recalls (openFDA) |
| `kite.ts` | BSE instrument dump from Kite (dormant-list source) |
| `trading-holidays.ts` | NSE trading-holiday calendar |
| `official-series-scheduler.ts` | Wed 21:35 slot running all official-series legs |
| `regulator-data.ts` | AI sweep of regulator metrics (Mon 21:40) |
| `self-heal-service.ts` | Detects problems and applies repairs (30-min sweeps; `fixed` counts only post-repair closures — reclassifications never inflate it) |
| `app-improvement-service.ts` | Hourly self-improvement pass |
| `alerts-service.ts` | Evaluates engine alerts into AlertEvent rows |
| `alert-digest-service.ts` | Builds the 21:15 daily digest |
| `engine-refresh-service.ts` | 21:00 engine pass: predictions, risk, technicals, exits |
| `monte-carlo-outcome-service.ts` | 21:30 Student-t MC outcome distributions |
| `portfolio-outcome-service.ts` | 21:45 copula-MC portfolio outcomes |
| `master-evidence-store.ts` | 22:00 master evidence: IC spreads, priors, correlations |
| `pit-freeze.ts` | Mon 20:30 point-in-time universe freeze |
| `walk-forward-service.ts` | Reconstructs past monthly predictions (24–60 months) |
| `walk-forward-learn-scheduler.ts` | Monthly 22:30 walk-forward + learning ritual |
| `prediction-learn-service.ts` | Learns weights/bias/confidence from realized accuracy |
| `scoring-outcome-rows.ts` | Score snapshots + realized 12m returns for evidence |
| `peer-benchmark-history-service.ts` | Mon 20:00 sector peer-benchmark snapshots |
| `truth-archive-service.ts` | Price-vs-TRI CAGR gaps, delisted ledger, PIT attrition |
| `monthly-review.ts` | Monthly prediction-accuracy review from DB |
| `rebuild-service.ts` | Staged protected wipe/rebuild of fetched tables |
| `stock-source-flags.ts` | Stock-side fetch planning/recording |
| `user-list-research.ts` | Refreshes deep-research dossiers for watchlist tickers (2h tick) |

### §7.8 `src/lib/` root — 36 service files (the glue)

| File | What it does |
|---|---|
| `db.ts` | THE database client: Prisma singleton on globalThis; normalizes `file:` URL; enables WAL with 6 retries + backoff |
| `db-bootstrap.ts` | Creates the SQLite file when missing: copies `db/schema-template.db`, or runs local `prisma db push` |
| `paths.ts` | Resolves runtime dirs: db dir, `logs/`, `backups/` (all beside the DB) + `ensureDir` |
| `admin-gate.ts` | Constant-time `x-admin-token` check vs `CP_INVEST_ADMIN_TOKEN` env (7 tests) |
| `api-helpers.ts` | Bounded body readers (JSON/text/bytes), sweep-POST helpers, fund-ID resolver — shared by all routes |
| `analytics-service.ts` | LRU-cached core: builds StockDetail bundles, company analytics, screener rows from the DB — feeds nearly every view (detail misses reuse the cache's quarterly/PEAD, master-evidence, consensus-prior and correlation copies — no per-view appSetting re-reads) |
| `app-log.ts` | JSONL `app.log` writer (rotation, tail, clear), console.error tap, boot info |
| `app-settings.ts` | Persists AI key/model (+ the discovered latest model rows), tour state, storage stats; re-materializes `.z-ai-config` at boot; `clearAiConfig(confirm)` refuses without the typed DELETE |
| `auto-fetch-control.ts` | DB-backed auto-fetch toggle (5s cache) + sweep-coordinator liveness gate |
| `boot-arms.ts` | Arms all 39 scheduled lanes; invoked by `/api/boot-arms` |
| `boot-grace.ts` | Boot clock, memory-pressure governor (defers scheduled work at rss ≥ 2.6GB or host free ≤ 350MB), per-engine stagger delays |
| `brain-service.ts` | Assembles the daily Brain Card (swing board, allocation, sector rotation, delivery) + grades matured calls (grading visits only rows that can still progress — a matured 6m call never occupies a take-200 slot); 2026-12-05: the swing board rows carry minerviniStage/minerviniProximity, the market gate carries the MINERVINI TIMING line and the card exposes minerviniTiming + minerviniRulebook stats |
| `backup-service.ts` | `VACUUM INTO` backups: integrity check, AI-key strip, sha256, keep-10 pruning (8 tests) |
| `analogue-compute.ts` | Historical-analogue cohort (ROCE/growth/mcap matched) + 12m base rates + drawdown expectation |
| `date-key.ts` | Strict `YYYY-MM-DD` → UTC ms parser rejecting invalid calendar dates |
| `exit-signal-context.ts` | Per-ticker prediction/technicals/alerts/vol context for exit-signal evaluation |
| `format.ts` | Indian-locale ₹/percent/score formatters + verdict color-tone helpers (UI-wide) |
| `fund-position-service.ts` | Fund position ledger: buy/sell units via FIFO, NAV valuation, archive |
| `fund-projection-compute.ts` | Fund long-horizon projections, style drift, holding readiness flags |
| `goal-fit-service.ts` | Sankalp pace context (required-CAGR band), MC distributions, ADV map |
| `goal-service.ts` | Goal profile CRUD, corpus valuation, GoalState simulation + snapshots |
| `log-policy.ts` | Silences console.log/info/debug unless `CP_INVEST_VERBOSE_LOGS=1`; swallows EPIPE |
| `paper-trading-service.ts` | Paper accounts/orders persistence + ledger reads |
| `portfolio-service.ts` | Portfolio/holdings CRUD + broker CSV import (Zerodha/Dhan/Groww; holding hydration is parallel — a cold 100-holding render never walks ~800 sequential reads) |
| `prediction-inputs.ts` | Assembles the ForwardPredictionInput: ~30 tilt/regime/SUE/calibration signals (sector-median growth memoized 10 min — no per-ticker table re-scans) |
| `report-view-error.ts` | Client helper: dedupes + POSTs React view errors to `/api/app-logs` |
| `safe-url.ts` | Validates external http(s) hrefs before rendering (7 tests) |
| `screener-universe.ts` | Whole-market screener rows (deep + snapshot tier) + filter payload sanitizer |
| `signal-ledger-service.ts` | Persists/grades EXIT/SWING/PAIR/INVEST/SHORT_TERM/AI_CONFIRM signals with triple-barrier outcomes (per-window grading — a >500-row ledger never starves newer signals; unresolvable 30-day contracts get the terminal UNRESOLVED marker + their own stats counter; P2002 upsert races count as skipped); V1.1.66: persistAiConfirmations writes the confirmation layer's verdicts (kind AI_CONFIRM, strategy swing-ai-confirmation:minervini / shortterm-ai-confirmation:greenblatt); V1.1.67: kind MUTUAL_FUND + persistMutualFundReads (strategy halan-money-box — the Halan deep reads, graded 3/6/12m) and the AI_CONFIRM module MUTUAL_FUND (strategy mutualfund-ai-confirmation:halan); V1.1.68: persistLongTermReads writes the Lynch+Mukherjea AI deep reads (kind INVEST, strategy longterm-ai-rulebook:lynch-mukherjea); V1.1.69 BUGFIX: the AI_CONFIRM module LONG_TERM now maps to its own strategy longterm-ai-confirmation:lynch-mukherjea — the ternary fallback had silently mislabeled it as mutualfund-ai-confirmation:halan (found by scripts/ai-separation-audit.ts) |
| `swing-automated-signal.ts` | NEW 2026-12-05 (V1.1.66): builds the AutomatedSignalContext for the swing side — the swing-board setup signal, upgraded to the exit-signals verdict when the name is held/watchlisted (buildTickerContext + buildExitSignal, EXIT REVIEW → SELL, REVIEW SOON kept) |
| `swing-ai-service.ts` | NEW 2026-12-05 (V1.1.66): the shared swing deep-read input builder (bars + deterministic Minervini reads + fundamentals + automated signal) — used by /api/swing-ai and the /api/ai-confirmations batch |
| `shortterm-ai-service.ts` | The extracted ST service layer (loadValue · loadEvents · the situations board · buildShortTermAiInputForTicker — V1.1.68: the input also carries the long-term quality overlay note built from the LT engines) — used by /api/shortterm-ai and the /api/ai-confirmations batch |
| `lt-ai-service.ts` | The long-term AI service layer — longTermDeterministicNotes (the per-name deterministic summary: Lynch verdict/category, the Mukherjea verdict + twin filter, the masters consensus, the ranker + gates + strict modes, compounder/defensive/growth scores, red flags, the valuation stage, the MoS, the rule-report verdicts — shared with the short-term overlay) + longTermFundamentalsNote + buildLongTermAiInputForTicker + buildLongTermAiCandidatesBoard (the automated best-stocks board over getAllAnalytics: top Long-Term Investment Score names, ungated first, with every master score for the AI crosscheck) — used by /api/longterm-ai and shortterm-ai-service.ts |
| `mutual-fund-ai-service.ts` | NEW 2026-12-05 (V1.1.67): the mutual fund service layer — loadDeepFundRows + shelfMediansOf + readHalanFund (the deterministic read) + buildHalanMfBoard (the money-box board) + buildMutualFundAiInputForFund (the per-scheme AI input with the podium context) + loadBestFundRows/halanFitForRows (the shared best-funds loader — /api/mutual-funds/best and the validateBest leg ride the ONE loader) — used by /api/mutual-fund-ai and /api/mutual-funds/best |
| `sqlite-busy-retry.ts` | Retries SQLITE_BUSY/locked with backoff+jitter; wraps DB writes |
| `trade-ledger-service.ts` | FIFO lot matching, STCG/LTCG labels, `sellHolding` transaction, FY summary |
| `utils.ts` | `cn()` tailwind-merge class helper (used by all UI components) |

### §7.9 `src/lib/` subfolders

| File | What it does |
|---|---|
| `ai/universal.ts` | THE AI gateway (only AI file, backend only): 12 provider presets (Z.AI default, OpenRouter, OpenAI, Groq, DeepSeek, Together, Mistral, Gemini, Anthropic, Ollama, LM Studio, generic); auto model resolution (V1.1.66: the discovered latest persists to `aiModelLatest`/`aiModelLatestAt` and is read back within the 6h TTL); the chat path rides NO circuit breaker — its own 2s/8s/20s exponential-backoff retries, the 10-minute AI-layer memo arms only after they exhaust; paced keyless web-search fallback (DuckDuckGo→Mojeek→Bing); honest keyless degrade |
| `code-links/index.ts` | Walks `src/tests/scripts/prisma`, scans files, builds + caches the import graph |
| `code-links/scanner.ts` | TS AST scanner: imports, exports, functions with body hashes |
| `code-links/graph.ts` | Resolves imports, computes dependents/hubs/orphans/duplicates |
| `code-links/types.ts` | Shared types for the link database |
| `export/export-utils.ts` | Client-side PDF exports (jsPDF + autotable, ₹→"Rs" WinAnsi) + Excel (exceljs) |
| `reports/pdf-reports.ts` | Server-side watchlist PDF reports to `~/cp-invest-reports`, 1/hour limit, retention pruning |
| `research/daily-engine.ts` | THE daily research engine: 18:45 IST whole-universe pass, classifies new/changed/moved companies, queues deep research, runs 11 auto phases, persists ResearchResult rows |

### §7.10 `prisma/` + `db/` — the data blueprint

| File | What it is |
|---|---|
| `prisma/schema.prisma` | THE data blueprint: 102 models, SQLite, `url = env("DATABASE_URL")` (models in §10) |
| `prisma/seed.ts` | Honest seed: seeds NOTHING when `src/db/` modules are absent (normal), exits 0 |
| `db/schema-template.db` | Schema-only SQLite template (regenerate: `bun scripts/make-schema-template.ts`) — copied at first boot |
| `db/custom.db` | YOUR live data (never ships, never zipped — copy this one file to back everything up) |
| `db/port-memory.json` | Remembered dev/start port (created by `scripts/dev.mjs`/`start.mjs`) |
| `db/logs/` | Runtime app logs when the DB lives outside the repo |

### §7.11 `scripts/` — 32 maintenance tools

| File | What it does / when it is used |
|---|---|
| `dev.mjs` | Standalone dev launcher: port-memory (base 3000, range 20) + 1GB heap + `--expose-gc` |
| `start.mjs` | Production launcher: `.next/standalone/server.js` on a port-memory port; also the Playwright webServer |
| `port-memory.mjs` | Shared port-picker library (remembered port → scan; used by dev.mjs + start.mjs) |
| `dev-daemon.sh` | Single-instance supervisor: keeps dev server alive, wipes stale `.next`, pre-warms routes |
| `dev-watchdog.sh` | Simpler loop: curl every 10s, relaunch if down, memory guard |
| `warm-routes.sh` | Pre-warms compiled routes after dev boot (documents the sandbox OOM class) |
| `regen-wiring-map.ts` | Regenerates WIRING-MAP.md GEN blocks; `--check` = drift gate (post-flight of every wiring task) |
| `version-sync.ts` | Version gate: package.json = tauri.conf.json = Cargo.toml = Cargo.lock = public zip name |
| `rollback-check.sh` | Pre-flight: version triangle + zip sidecars + log presence; exit 0 = proceed |
| `build-release-zip.ts` | Builds `public/CP INvest V<ver>.zip` + `.sha256` (owner order only) |
| `assemble-desktop.mjs` | Packs standalone build + seed DB + portable node.exe into `src-tauri/app/` (+ sidecar); `--check` validates; `--webview2 <dir>` embeds the fixed runtime |
| `make-icon.mjs` | Renders `src-tauri/app-icon.png` from the brand SVG (sharp) |
| `make-schema-template.ts` | Regenerates `db/schema-template.db` (schema-only) |
| `e2e-seed.ts` | Seeds the RELIANCE demo tape for e2e tests (Playwright global-setup) |
| `insert-reliance-demo-tape.ts` | Upserts 68 deterministic RELIANCE bars (the demo tape) |
| `import-grind.mjs` | Long-running sharded bulk universe importer (40-company batches, time-budgeted) |
| `import-no-fy.mjs` | One-shot import for N companies lacking FinancialYear rows |
| `fetch-all-runner.ts` | Detached FETCH-ALL runner with JSON heartbeat lines |
| `fetch-review-battery.ts` | Post-sweep audit: stage statuses, table counts, zombie-row check |
| `tracker-sweep.ts` | Standalone tracker-sweep runner: one lane (`insider` \| `orders` \| `corporate` \| `deals`) or `all`, force+backfill, JSON heartbeat lines — detached-console friendly |
| `data-fetch-simulation.ts` | Stress harness: runs every fetcher with real HTTP + probes read-only APIs |
| `perf-check-fetch.ts` | One real timing pass over every network leg (NSE lane, BSE lane) |
| `probe-sources.ts` | Probes all 57 source homepages + endpoints → `/tmp/source-probe.json` |
| `scan-sources.mjs` | Simpler GET scanner over the source directory |
| `api-smoke.ts` | Probes all 133 API routes on localhost:3000 (PASS/ALIVE/FAIL table) |
| `coverage-gate.ts` | Coverage floor: new files ≥80% lines (462-file exempt list) |
| `assertion-watch.ts` | `!` non-null assertion ratchet vs `assertion-baseline.json` |
| `perf-budget.ts` | TTFB/page-weight/chunk budgets at 110% of baseline |
| `sandbox-recovery.ts` | Post-reboot repair: file modes, `.env` append, demo-DB reseed |
| `iml-crosscheck.ts` | Cross-checks the masters canon against the source library zip |
| `ai-separation-audit.ts` | The four-AI separation audit (V1.1.69, 73 checks): canon id-set disjointness, per-engine rulebook text isolation, rulebook stats, the automated_signal+confirmation wiring in every prompt, parser isolation vs foreign-master rule ids, the repair semantics with the mandatory-reason law, and the master whitelist — run with `bun scripts/ai-separation-audit.ts` |
| `complete-delete-all.ts` | Implements the in-app delete-all (row counts ~60 tables, protects holding-referenced companies) |
| `gen-scan-literals.ts` | Prints ready-to-paste TS literals from `/tmp/source-probe.json` |

### §7.12 `src-tauri/` — the Windows desktop + Android shells (Tauri 2)

| File | What it is |
|---|---|
| `tauri.conf.json` | Tauri 2 config v1.1.68 (`com.cpinvest.terminal`): frontendDist `mobile-ui`, strict CSP (localhost only), updater plugin (pubkey + GitHub `latest.json`), NSIS-only bundle with `resources: ["app/**/*"]` (LIST form — REQUIRED), external sidecar `binaries/app-server`, perMachine install |
| `Cargo.toml` | Rust crate `cp-invest` v1.1.68; desktop-only shell + updater deps (target-gated `not(android|ios)`) |
| `src/lib.rs` | The whole shell logic (~500 lines): desktop `bootstrap()` — verifies installed `app/server.js` payload, seeds first-run DB (never overwrites), activates AI config, picks port **14200–14220** (`port-memory.json` in app data), spawns the node sidecar, tails stderr into rotating `logs/terminal.log`, waits ≤90s for TCP, opens the webview window; 6-hourly update check (NOTIFY only, never installs); kills sidecar on exit |
| `src/main.rs` | 5-line entry: windows_subsystem attr + `cp_invest::run()` |
| `build.rs` | Compile-time payload guard: panics if any canary (`app/server.js`, `app/.next/static`, `app/db/custom.db`) is missing; validates the resources list form; mobile targets skip guards |
| `capabilities/default.json` | Desktop capability: core + `shell:allow-execute` scoped ONLY to the sidecar binary + notification + updater |
| `capabilities/mobile.json` | Android capability: core + notification only |
| `tauri.android.conf.json` | Android overlay: empties `externalBin`/`resources` (sidecar payload stripped from APK) |
| `mobile-ui/index.html` | The single-file Android pairing page: type your server address, validates, keeps 5 recents in localStorage, redirects the webview |
| `icons/` | Full icon set: Windows ico + tiles, macOS icns, Linux PNGs, Android mipmaps, iOS AppIcon |
| `app-icon.png` | Brand icon source (rendered by `scripts/make-icon.mjs`) |

Desktop data folder (Windows): `%APPDATA%\com.cpinvest.terminal\` — `custom.db`, `backups/`, `logs/` (terminal.log + app.log), `.z-ai-config`, `port-memory.json`. PDF reports write to `~/cp-invest-reports/*.pdf` (reports are regenerable, retention-pruned). Installing a new version never touches this folder.

### §7.13 `tests/` — 526 test files + 6 e2e specs

| Area | Files | What it covers |
|---|---|---|
| `tests/engine/` | 221 (+ fixtures) | Math pins: every engine's formulas against hand-derived answers |
| `tests/api/` | 119 (+ snap fixture) | Route handlers invoked directly with module-mocked dependencies — every one of the 133 routes is referenced (WIRING-MAP §2 tiers: 128 DIRECT · 5 URL-ONLY) |
| `tests/lib/` | 183 (+ test-helpers) | Services + market-data fetch/verify/store lanes |
| `tests/e2e/` | 6 specs (17 tests) + `global-setup.ts` + `helpers.ts` + `fixtures/` | Full browser walks (Playwright): boot · tour · stock-card · data-import · rules · export-reports |
| `tests/payloads/` | 1 | `mf-multi-source-sweep.payload.ts` fixture |
| `tests/preload.ts` | — | Bun test preload: redirects DATABASE_URL to `/tmp/cc-test-sandbox.db`, sets `CC_TEST_RUNNER=1` + `CC_AI_SIMULATE_KEYLESS=1` |
| `tests/helpers/` | 4 | `fake-prisma-db.ts` (in-memory Prisma-like engine: `matches`/`queryRows`/`sortRows`), `fake-prisma-table.ts` (table factory over those primitives: `findMany`/`findFirst`/`findUnique`/`count`), `rng.ts` (seeded), `ai-config-fixture.ts` |

Naming mirror convention: `tests/engine/<name>.test.ts` ↔ `src/lib/engine/<name>.ts` · `tests/api/<name>-api.test.ts` ↔ `src/app/api/<name>/route.ts` · `tests/lib/<name>.test.ts` ↔ `src/lib/(market-data/)<name>.ts`.

### §7.14 `public/` + `.github/workflows/`

| Path | What it is |
|---|---|
| `public/logo.png` / `logo-64.png` | The app logo images (used by `brand-logo.tsx`) |
| `public/robots.txt` | Robots policy |
| `public/CP INvest V1.1.68.zip` + `.sha256` | The release zip (8.8 MB, 1,559 entries; built by `scripts/build-release-zip.ts`; git-tracked; served as a plain static file at `/<zip name>`; never nested inside the zip) |
| `.github/workflows/build-windows.yml` | CI: push to main + `v*` tags + manual → bun install → version-sync → Prisma → `next build --webpack` → portable Node → assemble → tauri NSIS → smoke test (install, poll DB+port, screenshot, uninstall) → artifact + GitHub Release on tags (rolling `latest-build` prerelease on every main push) |
| `.github/workflows/build-windows-offline.yml` | Manual dispatch only: same pipeline + WebView2 fixed-runtime embed (~440MB bigger offline installer); release assets uploaded with individually quoted paths (spaces in filenames are safe) |

### §7.15 Sandbox-only folders (NOT app code)

`.git/` · `.next/` · `node_modules/` · `.zscripts/` (sandbox supervisor) · `skills/` (AI skills reference) · `upload/` + `download/` (file transfer) · `tool-results/` (agent output captures) · `log/` (R3 session logs — permanent, never zipped, never edited). Do not document or modify these as app code.

---

## §8 Routes / screens / navigation

**There is exactly ONE user-visible route: `/` (src/app/page.tsx).** All 24 views switch inside that page. Hash deep-links work: `#/<view>` for the 22 nav views, `#/company/<id>` (dossier), `#/stock/<TICKER>` (live stock). No auth anywhere (see §12).

| View (hash) | Component file | Params | What it shows |
|---|---|---|---|
| overview `#/overview` | `overview-view.tsx` | — | Program summary |
| sankalp `#/sankalp` | `sankalp-view.tsx` + sections | — | Goal plan |
| watch `#/watch` | `watchlist-view.tsx` | — | Starred stocks + funds |
| portfolio `#/portfolio` | `portfolio-view.tsx` + sections | — | Holdings + theses + ledger |
| paper `#/paper` | `paper-trading-view.tsx` | optional prefill (ticker+price via `goPaperTrade`) | Virtual-money trading |
| research `#/research` | `daily-research-view.tsx` | — | Daily pass |
| live `#/live` | `live-market-view.tsx` | — | Live universe |
| liveStock `#/stock/<TICKER>` | `live-stock-view.tsx` | `ticker` (uppercase) | Live single stock |
| events `#/events` | `events-view.tsx` (+ `announcements-view.tsx`, `corporate-actions-view.tsx`, `wave-a-panels.tsx`) | — | Dated events |
| screener `#/screener` | `screener-view.tsx` (+ `nl-screener-view.tsx`, `rule-builder-view.tsx`, methodology panel) | filters in page state | Whole-market table |
| signals `#/signals` | `signals-view.tsx` | — | Strategy reads + ledger |
| best `#/best` | `best-stocks-view.tsx` | — | Top picks |
| compare `#/compare` | `compare-view.tsx` | — | Side-by-side |
| lab `#/lab` | `compounder-lab-view.tsx` | — | 10y scenario lab |
| backtest `#/backtest` | `backtest-lab-view.tsx` | — | Strategy backtests |
| predictions `#/predictions` | `predictions-view.tsx` (+ accuracy panels) | — | Prediction ledger |
| funds `#/funds` | `mutual-fund-view.tsx` + sections | `openFundId` (from watchlist) | Funds ranked + detail |
| planner `#/planner` | `planner-view.tsx` | — | Calculators |
| orders `#/orders` | `order-tracking-view.tsx` | — | Order wins |
| insider `#/insider` | `insider-trades-view.tsx` | — | SAST trades |
| corpIntel `#/corpIntel` | `corporate-intel-view.tsx` | — | Corporate intel |
| ipo `#/ipo` | `ipo-view.tsx` | — | IPO lifecycle |
| health `#/health` | `system-health-view.tsx` | — | System health |
| detail `#/company/<id>` | `stock-detail-view.tsx` + sections + helpers | `selectedId` | Full dossier |

**Navigation mechanics (all in `page.tsx` + `app-shell.tsx`):**

- `NAV_GROUPS` (app-shell.tsx): 7 sidebar groups; `MOBILE_VIEWS`: overview, signals, health, portfolio, planner, sankalp, watch, funds, paper (the money views usable on a phone — everything else shows the "needs a bigger window" screen below `md`).
- **Navigation functions (page.tsx):** `go(v)` (nav clicks) · `openCompany(id)` (dossier) · `openResearchTicker(t)` (dossier if known, else liveStock) · `openScreenerRow(id)` (snap: → ticker) · `openLiveStock(t)` · `goPaperTrade(t, price)` (paper prefill) · `openFundFromWatchlist(id)` (funds + openFundId) · `goEngineRegistry()` (screener + methodology scroll) · `askInEnglish()` (screener + ask seed) · `backFromDetail()` / `backFromLiveStock()` (in-page back buttons — deterministic, unchanged).
- **Back button with bounded history:** every navigation pushes the full current location `{view, selectedId, liveTicker, pendingFundId}` (type `NavLoc`) onto `navHistory` (capped at 100 entries — `NAV_HISTORY_CAP`; the oldest entry is silently dropped when the cap is hit, consecutive-duplicate entries deduped; the browser-back sync trim effect only ever touches the top, so the cap never disturbs it). The title-bar Back button (`app-shell.tsx`, leftmost control, `aria-label`/`title` "Back to <label>") calls `goBack()`: pops the top, restores view + all three params, `replaceState`s the matching hash, scrolls to top. Disabled (dimmed) when the stack is empty. **Alt+←** keyboard shortcut. `viewLabel(v)` (exported from app-shell) supplies human labels; `backLabel` (page memo) appends the company name/ticker for dossier/liveStock entries. A trim effect pops the top entry whenever it equals the current location — this keeps the stack coherent when the browser's own Back/Forward buttons (popstate → `onPop` → hash parse) consume a location, and self-heals stale entries after in-page back buttons.
- Browser URL: `pushHash` (pushState on nav) / `replaceHash` (replaceState on back); `parseHash` + popstate/hashchange listener restores state on browser back/forward and on deep-link load.
- `MotionView` animates view switches; `LazyBoundary` + `React.lazy` load each view on first open.

---

## §9 API

### §9.1 Backend endpoints (133 routes, all `src/app/api/<path>/route.ts`)

House contract: GET/POST JSON · success `{ ok: true, …data }` (some return bare payloads) · failure `{ ok: false, error }` · body reads bounded via `api-helpers.ts` · `force-dynamic` everywhere except `/api/engines` (static) · ⚿ = admin-gated (header `x-admin-token` = env `CP_INVEST_ADMIN_TOKEN` via `admin-gate.ts`). Sweep POSTs are async and return status. Each route's exact `@/lib` imports + test tier: WIRING-MAP.md §2.

| Route | Methods | What it does |
|---|---|---|
| `/api` | GET | Health stub |
| `/api/alert-digest` | GET, POST | Daily alert digest; POST rebuilds |
| `/api/alerts` | GET, POST | Alert feed + counts; POST marks read / re-evaluates |
| `/api/analyst-consensus` | GET | Analyst snapshot per ticker + SUE surprise math |
| `/api/announcements` | GET | Paginated filterable announcements + category counts |
| `/api/app-improvement` | GET, POST ⚿ | Self-improvement suggestions; dismiss/restore; manual pass |
| `/api/app-logs` | GET, POST | Tail app.log/terminal.log; POST records client JS errors |
| `/api/backtest` | GET | Saurabh Mukherjea / quality backtests (`?strategy=saurabh-mukherjea\|quality`) + DSR, PBO, trials ledger |
| `/api/backup` | GET, POST, PUT, DELETE ⚿ | Backup list/create/delete + custom location |
| `/api/backup/restore` | POST ⚿ | Table-by-table merge from uploaded SQLite backup |
| `/api/best-stocks` | GET, POST | Best-stocks lists; POST persists invest ledger |
| `/api/boot-arms` | GET | Arms all 39 boot schedulers (idempotent) |
| `/api/brain` | GET | The Brain summary card + brain-trail recap |
| `/api/swing-ai` | GET | NEW 2026-12-05: the per-name Minervini AI rulebook deep read — deterministic block (trend template · stage · proximity · VCP · post-breakout · sell rules · fundamental legs) + the AI judgment verdict (8-20 rule-cited findings, catalyst, earnings quality, risk flags) + rulebook stats; `?ticker=` required; without an AI key the deterministic block still serves with the honest degraded note |
| `/api/longterm-ai` | GET | The Lynch + Mukherjea long-term rulebook (V1.1.68) — `?ticker=` gives the per-name AI deep read (the deterministic LT readings + the stored fundamentals + the automated long-term signal as ground truth, then the AI verdict: aiSignal/aiConviction/scorePct · lynchCategoryRead · mukherjeaFilterRead · valuationRead · 8-20 rule-cited findings from BOTH masters · the mandatory confirmation of the automated signal; BUY/WATCH persists to the ledger as kind INVEST strategy longterm-ai-rulebook:lynch-mukherjea, non-abstaining confirmations as kind AI_CONFIRM module LONG_TERM); NO ticker serves the automated best-stocks board (top Long-Term Investment Score candidates with every master score, the twin-filter status, gates and red flags) PLUS the AI best-pick crosscheck (bestTicker + bestWhy + the per-candidate verdict table + the confirmation over the automated #1; `?limit=` caps the board at 1-10, default 6); without an AI key the deterministic blocks still serve with the honest degraded note |
| `/api/shortterm-ai` | GET | NEW 2026-12-05 (V1.1.65): the Greenblatt short-term rulebook — `?ticker=` gives the per-name deep read (deterministic value legs + event flags + signal, then the AI judgment verdict: situationClassification · marginOfSafetyRead · insiderRead · 8-20 rule-cited findings · risk flags; BUY/WATCH persists to the ledger as kind SHORT_TERM), NO ticker serves the deterministic situations board (top 40 names ranked situation-first over the stored CorporateActionRow/SastTrade/IpoEvent sweeps + value legs); without an AI key the deterministic blocks still serve with the honest degraded note |
| `/api/code-links` | GET | Codebase import-graph index: search, detail, refresh |
| `/api/companies` | GET | Stored-company list |
| `/api/companies/[id]` | GET | Full stock-detail analytics bundle (the dossier) |
| `/api/compare` | POST | 2–5 companies side-by-side + portfolio math |
| `/api/composite-fit` | GET, POST ⚿ | Composite weight-fit study; POST applies promoted multipliers |
| `/api/compounder-lab` | GET | Auto-fills compounder-lab inputs for a ticker |
| `/api/concall-transcripts` | GET, POST | Concall transcript tracker; POST background sweep |
| `/api/corporate-actions` | GET, POST | Corp-action tracker + backfill state; POST sweep |
| `/api/corporate-intel` | GET | Aggregated intel: segments, capex, subsidiaries, deals, ratings, F&O, SLB, PCR |
| `/api/credit-rating` | GET, POST | Rating history; POST fetches latest action (search + AI) |
| `/api/custom-screen` | GET, POST | Custom-screen metrics; POST runs the rule-tree screen |
| `/api/data-actions` | GET, POST ⚿ | FETCH-ALL / DELETE-ALL status; POST (delete needs confirm word) |
| `/api/data-freshness` | GET | Per-source freshness, completeness, failures, evictions |
| `/api/data-sources` | GET | 57-source directory + priority view |
| `/api/debug-memory` | GET | Node memory usage + cache stats |
| `/api/decision-journal` | GET, POST, PATCH | Decision journal; PATCH grades outcomes |
| `/api/deep-research` | GET, POST | Cached AI deep-research (202 when absent); POST fresh pass |
| `/api/engines` | GET | The engine registry (the only force-static route) |
| `/api/estimates` | GET | Analyst-estimate history per ticker |
| `/api/event-impact` | GET | Price impact of orders/insider/corp actions vs benchmark |
| `/api/exit-signals` | GET, POST | Exit signals for holdings + watchlist; POST refreshes |
| `/api/explain` | GET | Plain-English explanations of score/swing/exit/invest signals |
| `/api/factor-exposure` | GET | Top-scored stocks + benchmark-relative momentum |
| `/api/factor-math` | GET | Granger tests of 17 macro series vs market (30-min cache) |
| `/api/feature-drift` | GET | PSI + CUSUM drift detection over prediction drivers |
| `/api/fpi-sector-flows` | GET, POST | FPI sector flow rows; POST sweeps |
| `/api/fund-managers` | GET, POST | Manager join/leave events; POST diff sweep |
| `/api/fund-overlap` | GET | Pair / multi / portfolio holding-overlap math |
| `/api/fund-positions` | GET, POST | Fund ledger summary; POST records a lot |
| `/api/fund-positions/[id]` | DELETE | Archives a fund position |
| `/api/fund-positions/[id]/sell` | POST | FIFO fund redemption with fees + STCG/LTCG label |
| `/api/fund-switch` | POST | Fund-switch math: exit load, expense delta, LTCG headroom |
| `/api/fund-tools` | GET, POST | Fund terms (exit load) fetch; persistence matrix |
| `/api/goal` | GET, POST, PUT | Sankalp goal state/history/change log; PUT updates profile |
| `/api/google-trends` | GET, POST | India trending-searches days; POST syncs the RSS feed |
| `/api/grade-thresholds` | GET | Evidence panel for the 85/70/55/40 grade ladder |
| `/api/groww` | GET | Live Groww-sourced profile read (local fallback) |
| `/api/ai-confirmations` | GET, POST | The AI confirmation board (recent automated signals from ALL FOUR modules — ledger kinds SWING/EXIT/SHORT_TERM/INVEST mapped to their modules + the live mutual-fund best-funds podium rows — each with its module's AI verdict) and the batch run (top-10 re-read routed per module: swing→Minervini, shortterm→Greenblatt, longterm→Lynch+Mukherjea, mutualfund→Halan; ledger kind AI_CONFIRM) — V1.1.69 extended from the swing+shortterm pair to all four modules |
| `/api/mutual-fund-ai` | GET, POST | NEW 2026-12-05 (V1.1.67): the Halan mutual fund rulebook — GET without id serves the money-box board (every deep fund read on the deterministic legs, the four-cell byCell map, the 485-item coverage banner); GET `?id=` gives the per-scheme deep read (deterministic legs + cell map + signal, then the AI judgment verdict: cellFitRead · costRead · riskRead · 8-20 rule-cited findings · risk flags + the mandatory confirmation of the automated fit signal; BUY/WATCH persists to the ledger as kind MUTUAL_FUND); POST `{validateBest:true, topN}` re-reads the automated best-funds composite podium pick-by-pick and returns CONFIRM/UPGRADE/DOWNGRADE/REJECT with reasons and rule ids (persisted as AI_CONFIRM module MUTUAL_FUND); without an AI key the deterministic blocks still serve with the honest degraded note |
| `/api/holdings/[id]` | PATCH, DELETE | Update holding; DELETE archives (never erases) |
| `/api/holdings/[id]/sell` | GET, POST | FIFO sale preview / record with P&L + tax label |
| `/api/holdings/[id]/thesis-review` | GET, POST | Saved thesis reviews; POST builds + saves fresh |
| `/api/index-rebalances` | GET, POST | Index add/remove events; POST diff sweep |
| `/api/insider` | GET, POST | Insider (SAST) trades + quality grades; POST sweeps |
| `/api/ipo` | GET, POST | IPO tracker feed + stats; POST sweeps |
| `/api/kalman-beta` | GET | Kalman time-varying beta vs NIFTY 50 (10-min cache) |
| `/api/legal-proceedings` | GET | Stored IBBI/SAT rows mentioning a ticker |
| `/api/lender-metrics` | GET, POST | Lender metrics history; POST one ticker or wave sweep |
| `/api/live/analysis` | GET | Live-imports statements then runs full analytics |
| `/api/live/balance-sheet-backfill` | GET, POST | Null CA/CL/inventory backfill from Yahoo, batched |
| `/api/live/deep-history` | GET, POST | Deep-history import status; POST extends a batch |
| `/api/live/price-history` | GET, POST | Price-backfill status; POST backfills closes |
| `/api/live/quote` | GET | Fresh quote for one ticker |
| `/api/live/stock` | GET | Live stock dossier (quote, valuation, technicals) |
| `/api/live/sync` | GET, POST | Live-sync status; POST starts import (force/expand) |
| `/api/live/universe` | GET | Filterable live stock+ETF universe with movers |
| `/api/logs-clear` | GET, POST ⚿ | GET confirm word; POST wipes ALL logs |
| `/api/logs-export` | GET | Errors/repair-targets/improvements as one JSON bundle |
| `/api/math-audit` | GET | Formula self-test audit across every engine |
| `/api/meta` | GET | Sectors, universe stats, sync status, source hierarchy |
| `/api/meta-edge` | GET | Measured prediction edge vs benchmark, Wilson CI |
| `/api/methodology` | GET | Full methodology text: rules, kernel, freezes, formulas |
| `/api/monthly-review` | GET | Monthly ritual: persisted first-wins diary |
| `/api/momentum` | GET | Momentum score for one ticker from stored closes |
| `/api/mutual-funds` | GET, POST | Fund list + filters + universe changes; POST sweeps |
| `/api/mutual-funds/[id]` | GET, POST | Fund detail + holdings slices; POST sweeps that fund |
| `/api/mutual-funds/[id]/risk-metrics` | GET | Fund risk metrics (vol, Sharpe, Sortino, alpha/beta) |
| `/api/mutual-funds/[id]/scenarios` | GET | Stored scenario-outcome reads for one fund |
| `/api/mutual-funds/best` | GET | Best funds per category from deep-tier analyzed funds; V1.1.67: rides the shared loader in mutual-fund-ai-service.ts and every pick carries halanFit (the two-book rulebook verdict + cells + hardFails) |
| `/api/mutual-funds/nav-backfill` | GET, POST | NAV history backfill status; POST bounded batch |
| `/api/nl-screener` | POST | LLM converts English screen → filters (regex fallback), runs it |
| `/api/open-external` | POST | SSRF-guarded open of a URL in the OS browser |
| `/api/orders` | GET, POST | Order-win tracker feed; POST sweeps |
| `/api/orders/impact` | GET | Revenue-impact estimate of one order win |
| `/api/overview` | GET | Portfolio overview: sectors, holdings, earnings, cash |
| `/api/pairs` | GET | Engle–Granger pair scan over top-120 (15-min memo) |
| `/api/paper-trading` | GET, POST | Paper accounts/orders/ledger |
| `/api/peer-benchmark` | GET | Sector-peer benchmark percentile for a ticker |
| `/api/peer-benchmark/history` | GET, POST | Weekly peer-benchmark history; POST weekly pass |
| `/api/portfolios` | GET, POST | Portfolio list + sales ledger; POST creates |
| `/api/portfolios/[id]` | GET, PATCH, DELETE | Get/update/delete (DELETE needs confirm "DELETE") |
| `/api/portfolios/[id]/holdings` | POST | Adds a holding (thesis ≥ 20 chars enforced) |
| `/api/portfolios/import` | POST | Broker CSV import (Zerodha etc., 1 MB cap) |
| `/api/position-sizing` | GET | Position bands, inverse-vol sizing, overlap warnings |
| `/api/prediction` | GET, POST | Forward predictions; POST saves what-ifs |
| `/api/prediction-accuracy` | GET, POST | Accuracy ledger: hit rates, calibration, MZ/DM/SPRT; POST learn |
| `/api/prediction/outlook` | GET | Sentiment-anchored prediction outlook for a ticker |
| `/api/rbi-official` | GET, POST | RBI/CCIL official rate cross-check; POST sweeps |
| `/api/rebuild` | GET, POST ⚿ | Analytics rebuild status; rebuild with confirm word |
| `/api/regime-3state` | GET | 3-state HMM regime fit on NIFTY closes |
| `/api/regime-snapshot` | GET | VIX percentile, breadth, delivery, flows, deploy plan |
| `/api/regulator-data` | GET, POST | NPCI/AMFI/IMD/CEA/PPAC/TRAI metrics; POST sweeps |
| `/api/replay` | GET | Point-in-time Saurabh Mukherjea twin-filter replay for a fiscal year (payload keys `saurabhMukherjea`/`saurabhMukherjeaStatus`) |
| `/api/reports` | GET, POST | Lists/downloads generated PDFs; POST regeneration |
| `/api/research` | GET | Daily research engine: status, rows, sectors, company |
| `/api/risk` | GET | Per-ticker risk analytics vs benchmark |
| `/api/risk/portfolio` | GET | Concentration, VaR/CVaR, drawdown, tax harvest |
| `/api/score-evidence` | GET, POST | Score-vs-realized-return evidence; POST learn |
| `/api/score-history` | GET | Score snapshots, trends, deltas, sparklines, changelog |
| `/api/scoring-v2` | GET | Sector-relative, momentum, ensemble, risk overlay |
| `/api/screen` | GET, POST | Whole-market screener; POST applies sanitized filters |
| `/api/sector-valuation` | GET | Median FY-end P/E, P/B by sector |
| `/api/self-heal` | GET, POST ⚿ | Problems/repairs; manual pass |
| `/api/sentiment` | GET, POST | Announcement sentiment per ticker; POST rescores |
| `/api/settings` | GET, POST ⚿ | AI config, auto-fetch, storage, tour |
| `/api/shareholder-yield` | GET | Dividend + buyback − dilution yield math |
| `/api/shareholding` | GET, POST | Shareholding-pattern history; POST fetches |
| `/api/short-interest` | GET, POST | NSE short-selling disclosures; POST syncs 3 days |
| `/api/signals/ledger` | GET, POST | Append-only signal ledger (MFE/MAE vs TRI); POST grades |
| `/api/stock-context` | GET | Analyst revisions, surveillance flags, regime |
| `/api/survival` | GET | Drawdown ladder, constitution trim, allocation, taxes |
| `/api/system-health` | GET | Source health, verification stats, DB size, backups, circuits |
| `/api/system-logs` | GET | Read-only tail of the dev server's dev.log |
| `/api/truth-archive` | GET | Era label, PIT attrition, delisted-scrips ledger |
| `/api/valuation/dcf` | POST | 3-scenario DCF bundle with input overrides |
| `/api/verification` | GET | Data-verification coverage statistics |
| `/api/walk-forward` | GET, POST | Walk-forward status; idempotent month reconstruction |
| `/api/watchlist` | GET, POST, DELETE | Watchlist rows (stocks + funds; POST stock tickers must pass the NSE-style charset whitelist `[A-Z0-9&-. ]` — garbage tickers 400; unknown-ticker-with-explicit-name stays allowed by owner design "user knows better"; an empty note body clears a stored note) |

### §9.2 External sources & SDKs

- **z-ai-web-dev-sdk** (backend only, `lib/ai/universal.ts`): LLM chat completions + vision for AI deep-research, NL screener, intelligence, sentiment; 12 provider presets; keyless degrade to DuckDuckGo→Mojeek→Bing web search.
- **57 documented data sources** (full machine table: WIRING-MAP.md §6). LIVE-FETCH 16 (direct fetchers in market-data/): BSE India, PIB, Screener.in, Google Finance, TradingView, IBBI, SAT, PPAC, USFDA, AMFI, Paisabazaar, MFAPI.in, AdvisorKhoj, Google Trends, ValuePickr, Moneycontrol news. SEARCH-ANGLE 24 (queried by AI web-search). AI-SOURCED 17 (arrive via AI research passes). All keyless public sites; politeness enforced by `http.ts`.
- **Windows release pipeline** external calls: GitHub Actions (tauri-action, artifact/release upload), portable Node download. The desktop app's updater checks GitHub `latest.json` (notify only).

---

## §10 Data layer

**Database:** SQLite via Prisma 6 (`src/lib/db.ts` singleton; WAL enabled; `sqlite-busy-retry.ts` for lock contention; `wal-checkpoint.ts` nightly TRUNCATE). Single file `db/custom.db` (created from `db/schema-template.db` on first boot). No migrations folder — schema changes go through `prisma db push` + `scripts/make-schema-template.ts` (schema history is git, not migration files).

**102 models (prisma/schema.prisma), grouped:**

- **Companies + fundamentals:** Company, FinancialYear, LiveStock, QuarterlyResult, QuarterlyBalanceSheetRow, SegmentResult, SubsidiaryFinancial, ShareholdingSnapshot, OrderBookYear
- **Prices:** StockPricePoint, BenchmarkRow, SectorIndexPoint, BseBhavcopyRow, DeliveryStatRow, BhavcopyArchiveRow, FoBhavcopyRow, SlbBhavcopyRow
- **Events/trackers:** Announcement, CorporateActionRow, CompanyOrder, OrderWin, SastTrade, IpoEvent, BulkBlockDeal, IndexRebalanceEvent, IndexMembershipRow, RatingActionRow, CreditRatingSnapshot, LegalProceedingRow, SebiOrderRow, SurveillanceFlag, SurveillanceFlagHistory, EarningsDate, DividendEvent, MfDividendEvent
- **Funds:** MutualFund, FundNavPoint, FundHolding, FundHoldingsCheck, FundPosition, FundLot, FundSale, FundManagerEvent, FundStyleSnapshot, FundUniverseChange, FundProjection, FundScenarioOutcome
- **Scores + predictions:** ScoreSnapshotRow, ScoreChangelog, PredictionSnapshot, MonteCarloOutcome, PortfolioOutcomeSnapshot, WeightLearnLog, SignalRecord, SignalOutcome, BrainCallRow
- **User's own money:** Portfolio, Holding, TradeLot, SaleRecord, GoalProfile, GoalProfileLog, GoalSnapshot, WatchlistItem, DecisionJournalEntry, ThesisReview
- **Paper trading:** PaperAccount, PaperOrder
- **Research:** ResearchDay, ResearchResult, DeepResearchRow, DailyDigest
- **Macro/regulator:** MarketIndicatorPoint, MarketFlowDay, MarketBreadthRow, FpiSectorFlowDay, RegulatorDataPoint, GoogleTrendRow, SectorValuationYear, AnalystEstimateSnapshot, QuarterlyEstimateRow, PITUniverseRow, PeerBenchmarkSnapshot
- **System:** AppSetting, DataSourceFlag, VerificationLog, ProblemLog, HealAction, ImprovementSuggestion, TradingHoliday, FnoBanRow, ParticipantOiRow, ShortInterestRow, FdaApprovalRow, FdaRecallRow, MonthlyDiaryRow, CapexProject, ConcallTranscript

**Local storage & cache keys:**

| Store | Key / place | Written by | Read by |
|---|---|---|---|
| localStorage | `cc-sidebar-collapsed` ("1"/"0") | app-shell.tsx | app-shell.tsx |
| localStorage | `cc-tour-completed` ("1") | first-run-tour | page.tsx tour gating |
| localStorage | mobile-ui server recents (5) | Tauri Android pairing page | same |
| File | `.z-ai-config` (JSON baseUrl/apiKey/model) beside DB | app-settings.ts | z-ai SDK + tests |
| File | `db/custom.db` (+ -wal/-shm) | Prisma | everything |
| File | `logs/app.log`, `logs/terminal.log` (rotating JSONL) | app-log / Tauri shell | app-log-panel, /api/app-logs |
| File | `backups/*.db` (VACUUM INTO, keep 10) | backup-service | restore |
| File | `~/cp-invest-reports/*.pdf` (1/hour, retention-pruned) | pdf-reports | /api/reports download |
| File | `db/port-memory.json` | dev.mjs/start.mjs/Tauri shell | launchers |
| Memory | market-data `cache.ts` TTL cache (60k entries, in-flight dedupe) | fetchers | routes/services |
| Memory | analytics-service LRU (StockDetail bundles) | analytics-service | routes |
| Memory | `globalThis` Prisma singleton, boot clock, memory-governor sample, code-links graph cache | db/boot-grace/code-links | all |

---

## §11 State management

No Redux/Zustand/Context — all client state is React hooks in `page.tsx` (the single stateful page), passed down as props. Server state arrives via fetch + polling.

| State (owner) | Holds | Written by | Read by |
|---|---|---|---|
| `view` (page.tsx) | Current view (24 union) | `go`, `openCompany`, `goBack`, popstate | AppShell (active nav), view switch |
| `navHistory` (page.tsx, NEW) | Bounded stack of `NavLoc` (cap 100 — oldest silently dropped) | every nav fn (`pushCurrent`), `goBack`, trim effect | Back button (`canGoBack`, `backLabel`), `goBack` |
| `selectedId` / `detail` / `loadingDetail` | Company dossier id + payload | `openCompany`, fetch effect | StockDetailView |
| `liveTicker` | Live-stock ticker | `openLiveStock`/`openResearchTicker`/`goBack` | LiveStockView |
| `pendingFundId` | Fund to auto-open | `openFundFromWatchlist`/`goBack` | MutualFundView |
| `paperPrefill` | Paper-trade prefill (ticker, price, nonce) | `goPaperTrade` | PaperTradingView |
| `filters` / `rows` / `matched` / `total` / `appliedSummary` / `sectors` | Screener state | POST /api/screen effect, filter rail | ScreenerView, SignalsView, page header counts |
| `companies` | Global-search company list | /api/companies | GlobalSearch, compare/lab/portfolio views |
| `liveSync` / `liveMeta` / `dataVersion` | Live-import progress + universe meta + data refresh counter | /api/live/sync poll | SyncDot, dataVersion re-fetch effects |
| `researchStatus` / `researchToday` / `researchDays` | Daily engine status | /api/research poll | DailyResearchView, SyncDot, shell |
| `watchTickers` / `watchFundIds` | Starred sets (optimistic + rollback on API fail) | toggleWatch(Fund) | Watchlist badges, screener stars |
| `askSeed` | NL-screener ask trigger | `askInEnglish` | ScreenerView |
| `registryRequest` | Methodology-panel open request | `goEngineRegistry` | MethodologyPanel |
| `tourEligible` | First-run tour gate | localStorage effect | FirstRunTour |
| Local component state | `collapsed`, `mobileOpen`, `footerOpen` (app-shell) · tab/selection state per view | — | — |
| Server-side | TTL/LRU caches (§10), boot clock, 39 scheduler lanes | instrumentation/boot-arms | routes/services |
| DB rows | `AppSetting` (auto-fetch toggle, AI config, tour) | settings routes | services |

---

## §12 Auth & permissions

- **No user login.** The app is single-user, local-first. NextAuth is not installed.
- **Admin gate** — `src/lib/admin-gate.ts`: mutating/admin routes compare header `x-admin-token` against env `CP_INVEST_ADMIN_TOKEN` in constant time (7 tests). Routes gated: backup*, data-actions (delete), logs-clear, rebuild, self-heal (manual), settings (POST actions), app-improvement (manual), composite-fit (apply).
- **Cross-site API shield** — `src/proxy.ts` middleware: refuses `/api/*` requests whose sec-fetch-site/origin does not match the host (loopback-aware, http-only for cross-port loopback). No CSRF tokens needed because the browser page is same-origin.
- **SSRF guard** — `/api/open-external` + `lib/safe-url.ts`: only public http(s) URLs can be opened/rendered; private hosts blocked.
- **Desktop** — Tauri CSP (localhost only), capability files scope shell:execute to the one sidecar binary; perMachine install.
- **Secrets** — the single AI key lives in `.z-ai-config` next to the DB (stripped from backups by backup-service); admin token in env, never in code; API-KEYS.md documents the one-key philosophy.

---

## §13 Business rules & logic

| Rule | Where it lives (file · function) |
|---|---|
| Master whitelist (5 investors, one domain each; new masters = owner only) | `AGENTS.md` R0-a · `engine/masters-canon.ts` (1,645 items; drift gate tests/engine/masters-canon.test.ts) |
| Long-term consensus = Mukherjea + Lynch + Greenblatt-MF only (Bayesian) | `engine/investor-rules.ts` `bayesianConsensusOf` |
| Saurabh Mukherjea twin filter (rev growth ≥10% AND ROCE ≥15% every year) | `saurabhMukherjeaTest` kernel inside `engine/saurabh-mukherjea.ts`; verdict ladder `SAURABH MUKHERJEA PASS` / `NEAR PASS` / `FAIL` / `INSUFFICIENT DATA` |
| Greenblatt Magic Formula (EBIT/EV earnings yield, EBIT/(NWC+NFA) ROC, G-sec hurdle) | `engine/joel-greenblatt.ts` |
| Null-honest math (missing inputs → null, never zeros) | `engine/math.ts` (all 91 helpers null-safe; formula-audit self-tests; `prevAdjacent` bounds/NaN-guarded; `zscore` rejects non-finite inputs — both pinned in the kernel ledger) |
| Verify before write (bad data never reaches main tables) | `lib/market-data/verification-service.ts` (R9) + `engine/data-verification.ts` |
| FIFO lot matching + STCG/LTCG labels (Indian holding-period law) | `lib/trade-ledger-service.ts` · `engine/indian-tax.ts` (versioned tax table) |
| Goal kernel (capital × SIP × step-up × CAGR × horizon) | `engine/goal-math.ts` |
| Grade ladder 85/70/55/40 from realized returns | `engine/grade-thresholds.ts` |
| Position caps / sector caps / cash floor (constitution) | `engine/constitution-guardrails.ts` + sankalp constitution parse |
| Indian round-trip cost model (D14) | `engine/trade-cost.ts` |
| Backtest honesty (deflated Sharpe, PBO/CSCV, trials ledger) | `engine/deflated-sharpe.ts` · `engine/backtest-overfitting.ts` · `engine/backtest.ts` |
| Prediction honesty (conformal bands, calibration, error taxonomy) | `engine/conformal-prediction.ts` · `probability-calibration.ts` · `error-taxonomy.ts` |
| Score moves ≥5 points get changelogged | `engine/score-changelog.ts` |
| Exit ladder HOLD/HOLD&ACC/REVIEW SOON/EXIT REVIEW | `engine/exit-signals.ts` |
| AI confirmation over every automated signal (CONFIRM/UPGRADE/DOWNGRADE/REJECT + the reason + the decisive rule ids) | `engine/ai-signal-confirmation.ts` (parseAiConfirmation — a non-ABSTAIN without a reason is dropped) · swing-ai-engine/shortterm-ai-engine/mutual-fund-ai-engine/longterm-ai-engine deep reads · `/api/ai-confirmations` + POST `/api/mutual-fund-ai` validateBest (the best-funds podium re-read) + GET `/api/longterm-ai` (the best-stock crosscheck confirms/rejects the automated #1) · ledger kind AI_CONFIRM (modules SWING/SHORT_TERM/MUTUAL_FUND/LONG_TERM) |
| Rolling 12-year history window (no fetch beyond 12y; older rows pruned as new data arrives; user records never pruned) | `market-data/history-cap.ts` (HISTORY_CAP_YEARS 12 · pruneHistoryOlderThanCap 12h cooldown, wired into the continuous-sweep heartbeat) · mf-nav-backfill (NAV pre-write filter) · yahoo/deep-history/index-valuation fetch caps |
| The saved AI key never resets itself; deletion is the deliberate two-step type-DELETE flow | `app-settings.ts` (clearAiConfig refuses without confirm "DELETE") · `ai/universal.ts` (the DB key row fallback + re-materialisation) |
| Holding thesis ≥20 chars on add | `/api/portfolios/[id]/holdings` validation |
| Every canon item appears exactly once (measured row w/ cite, or displayed principle) | masters-canon.test.ts |
| No comments in code; 100% English; brand "CP INvest" capital N | AGENTS.md R27/R1/R11 (pinned by tests) |

---

## §14 UI system

**Theme.** next-themes (class strategy, system default) mounted in `layout.tsx`; `.dark` class flips the CSS-variable set; toggle in the title bar (System/Light/Dark with hints); persists via next-themes localStorage; changes apply instantly (no reload — verified).

**Tokens.** `src/app/globals.css` — Tailwind v4 CSS-first: shadcn variable set + the custom **terminal ramp** `term-bg / term-surface / term-inset / term-border / term-border-strong / term-fg / term-muted / term-subtle / term-faint`; type scale text-10…text-30 (13 = body); 4px spacing grid; WCAG-documented light/dark values. **Accent = teal** (brand accents, active nav, links); semantic: emerald (good/running), amber (warning/rate-limited), rose (errors/validation). No indigo/blue.

**Shared components (props):** `ViewHeader{icon,title,plain,subtitle,help,onMethodology?}` · `SectionCard/Stat/Badge/filter inputs` (ui-bits) · `TerminalTable` (sortable, paginated, expandable, loading/error/empty) · `Scorecard` (0–100 + confidence) · `LazyBoundary` · `MotionView` (view transitions) · `PanelNote` error/empty notes (panel-bits) · `BrandLogo` · `ExportButton` (pdf/excel + toast) · shadcn primitives (§7.4). Header controls: Back, menu, logo, detail chip, GlobalSearch (combobox, arrow-key nav), AutoFetchToggle, SyncDot popover, AlertsBell, ThemeToggle, SettingsButton.

**Recipes:** chips `X-500/40` borders · notices `X-500/30` · actions `X-600/50` · validation `rose-500/60` · hover `X-500/50`; text weight pairs 700/300, icons 600/400; solid bar fills with floor coverage; disabled = opacity-40 + pointer-events-none; touch targets ≥40px (h-10/w-10); focus rings `ring-3 ring-ring/50`.

**Responsive.** Mobile-first CSS but product law = desktop+tablet (R7): below `md` the shell hides except the 9 MOBILE_VIEWS; the "needs a bigger window" fallback grid shows instead. Sidebar collapses to 56px (persisted). Sticky header + sticky footer (`mt-auto`) via flex column shell.

---

## §15 Utilities, helpers, hooks, services

- **Numeric kernel:** `engine/math.ts` — every stat helper (null-safe CAGR, means, percentiles, band scores, rank-IC…). Never reimplement math.
- **Formatters:** `lib/format.ts` — ₹ Indian locale, percent, score, verdict tones. Used by every view.
- **Class merge:** `lib/utils.ts` `cn()`.
- **Dates:** `lib/date-key.ts` strict ISO keys; `market-data/nse-csv-dates.ts` NSE dates; `panel-bits` display formatter.
- **Bounded IO:** `lib/api-helpers.ts` (body readers, sweep posts, fund-ID resolver).
- **DB helpers:** `db.ts`, `db-bootstrap.ts`, `sqlite-busy-retry.ts`, `paths.ts`, `wal-checkpoint.ts`.
- **Boot/stability:** `boot-arms.ts`, `boot-grace.ts` (memory governor), `instrumentation*.ts`, `log-policy.ts`.
- **AI:** `ai/universal.ts` (only AI surface; backend only).
- **Self-inspection:** `code-links/*` + `/api/code-links` + WIRING-MAP generation.
- **Exports:** `export/export-utils.ts` (client PDF/Excel), `reports/pdf-reports.ts` (server PDFs).
- **Persistence services:** portfolio/trade-ledger/fund-position/goal/goal-fit/paper-trading/signal-ledger/analytics/screener-universe/backup/app-settings/auto-fetch-control/brain-service/analogue-compute/prediction-inputs/exit-signal-context.
- **Hooks:** none custom remain (use-toast/use-mobile deleted); React built-ins + `useTheme` (next-themes) only.

---

## §16 Error handling & logging

| Layer | What catches errors | How the user sees it |
|---|---|---|
| React views | `error.tsx` (route boundary), `global-error.tsx` (root, own html), `LazyBoundary` (per lazy view) | Terminal-styled card + "Reload view"; both POST to `/api/app-logs` via `report-view-error.ts` (deduped) |
| Client fetches | `.catch` on every view fetch → error state per panel | Honest error notes (`PanelNote`), never silent blanks; page-level red alert strip in page.tsx |
| API routes | try/catch in every handler → `{ ok:false, error }` | Toasts/inline text; no stack traces leak |
| Engine math | null-honest returns; formula-audit self-tests (`/api/math-audit`) | "no data yet" states |
| Data pipeline | verification rejects → VerificationLog; ProblemLog rows; circuit breaker per host; SQLITE_BUSY retry | Freshness strip shows stale/failed sources honestly |
| Server | `instrumentation-node.ts` unhandledRejection/uncaughtException → app.log; `log-policy.ts` silences console noise (errors only) | System Health view + `/api/app-logs` viewer + `/api/logs-export` bundle |
| Self-heal | `market-data/self-heal-service.ts` classifies problems + applies repairs every 30 min | Health view "what the self-heal engine did" |
| Desktop shell | Tauri sidecar stderr tailed to rotating terminal.log; payload canaries at build+boot | Desktop log viewer; boot fails honestly if payload missing |
| Tests | assertions themselves; coverage-gate + assertion-watch ratchets | CI failures |

---

## §17 Testing

- **Runner:** `bun test` via `bunfig.toml` (preload `tests/preload.ts` → throwaway DB `/tmp/cc-test-sandbox.db`, `CC_TEST_RUNNER=1`, `CC_AI_SIMULATE_KEYLESS=1`). Groups: `bun run test` = engine + api + lib. **Current health (2026-12-06, V1.1.68): engine 5750/0 (223 files) · api 943 + 1 order-flake that passes standalone (120 files — the same flake exists on the pristine V1.1.67 baseline) · lib 3034 pass + 13 environmental skips (0 fail, 183 files, `SANDBOX_NO_NET=1` — the network lanes skip; green with live net on the owner's machine).**
- **`tests/engine/` (221 files):** hand-derived known answers pin every engine's math; registry tests pin the 233-entry catalog + version; masters-canon drift gate; formula-audit (1,745 known-answer checks, incl. the prevAdjacent/zscore hardening pins).
- **`tests/api/` (119 files, 940 tests):** handlers invoked directly with module-mocked dependencies (`tests/helpers/fake-prisma-db.ts` in-memory Prisma-like engine); every route covered (WIRING-MAP §3).
- **`tests/lib/` (183 files):** services + market-data lanes (network-touching files are environmental; `SANDBOX_NO_NET` guard; green on the owner's machine).
- **`tests/e2e/` (6 specs, 17 tests, Playwright):** boot (terminal boots, zero page errors) · tour · stock-card (RELIANCE dossier) · data-import (broker CSV) · rules · export-reports (PDF). Global setup seeds the RELIANCE demo tape (`scripts/e2e-seed.ts`). **17/17 verified on a 4GB machine** — `playwright.config.ts` caps workers (CI 2 / local 1) so one browser runs at a time; run via `bun run e2e` (built standalone, :4173) or `bun run e2e:dev` (dev server, :3000).
- **Gates:** `scripts/coverage-gate.ts` (new files ≥80% lines; 462-file exempt list frozen in coverage-baseline.json) · `scripts/assertion-watch.ts` (`!` ratchet, baseline 1713) · `scripts/perf-budget.ts` (TTFB/weight at 110%) · WIRING-MAP `--check` drift gate.
- **Not covered:** no unit tests on React components (e2e covers the golden paths); CI does not run the bun suites (local discipline). Route-level coverage is complete — 133/133 referenced (WIRING-MAP §2).

---

## §18 Build, deploy & CI/CD

- **Dev:** `bun run dev` → `scripts/dev.mjs` (port 3000, Turbopack, tee dev.log). The sidecar caps dev memory: node old-space 1024 MB (`NODE_OPTIONS --max-old-space-size`), Turbopack 1024 MB (`CC_DEV_TURBOPACK_MEMORY_LIMIT_MB` → `next.config.ts`), `RAYON_NUM_THREADS=2`, `UV_THREADPOOL_SIZE=4`, plus `turbopackFileSystemCacheForDev` for warm restarts — first compile verified inside the 3.9 GB sandbox; production build and Tauri settings are untouched. Keep one consumer at a time (R18).
- **Production build:** `bun run build` = `next build --webpack` (REQUIRED on Windows: Turbopack chunk names carry `:` → EINVAL) + standalone copy steps (static + public + db template into `.next/standalone`).
- **Release zip (owner order only):** `bun scripts/build-release-zip.ts` → `public/CP INvest V<ver>.zip` + `.sha256` (8.7 MB, 1,545 entries at V1.1.67, fresh-unzip empty state verified). Zip excludes live DBs (only `db/schema-template.db`), `log/`, `worklog.md`, nested zips.
- **Version law:** package.json = tauri.conf.json = Cargo.toml = Cargo.lock = zip name (`scripts/version-sync.ts` gate; pre-flight `scripts/rollback-check.sh`). App patch +1 per zip (R11); ENGINE_REGISTRY_VERSION moves independently per engine-changing task (R6).
- **CI (`.github/workflows/build-windows.yml`):** push to main (+ rolling `latest-build` prerelease) · `v*` tags (versioned Release + latest.json) · manual. Pipeline: bun install --frozen-lockfile → version-sync → prisma generate → pristine schema-only db → `next build --webpack` (+ canary) → portable Node v22.14.0 → `assemble-desktop.mjs --check` + real → payload canary → tauri-action NSIS → artifact + release. Smoke test step: install, poll DB+port, screenshot, uninstall.
- **Offline installer (`build-windows-offline.yml`):** manual dispatch only; embeds the WebView2 fixed runtime (~440MB bigger); release assets uploaded with individually quoted paths (filenames contain spaces).
- **Desktop data:** `%APPDATA%\com.cpinvest.terminal\` (DB, backups, logs, reports) — never touched by installs. Updater checks GitHub `latest.json` every 6h and NOTIFIES only.
- **Deploy targets:** this sandbox (dev server :3000 behind Caddy :81) and Windows end-user machines (NSIS installer). No cloud hosting.

---

## §19 Conventions & recipes

**Naming & structure laws:** routes import only via `@/lib/*` (never relative) · views fetch only via `fetch("/api/…")` (never import engines/db) · engines are pure (no React, no Prisma) · all math through `engine/math.ts` · tests mirror source paths (`tests/<group>/<name>.test.ts`) · big views split `-view/-view-sections/-view-types/-view-helpers` · zero comments in any code (R27) · 100% English (R1) · brand "CP INvest" (capital N, R11) · new user-visible surfaces join the brand tests same task.

**Recipe — add a new engine:** 1) `src/lib/engine/<name>.ts` (pure TS, math.ts) → 2) register in `registry.ts` ENGINES (id/name/category/file/purpose/entryPoints/testFile/auto) + bump ENGINE_REGISTRY_VERSION → 3) wire through `engine/index.ts` if routes need it → 4) mirror test `tests/engine/<name>.test.ts` (hand-derived answers) → 5) health check in `market-data/self-heal-service.ts` if pipeline → 6) `bun scripts/regen-wiring-map.ts` (+ `--check`) → 7) extend `formula-audit.ts` if formula-bearing.

**Recipe — add a new API route:** 1) `src/app/api/<name>/route.ts` (`@/lib` imports only; `{ok,data}`/`{ok:false,error}`; bounded bodies via api-helpers) → 2) admin-gate if mutating → 3) register source in `source-registry.ts` if it fetches → 4) mirror test `tests/api/<name>-api.test.ts` → 5) regen wiring map.

**Recipe — add a new view/panel:** 1) `src/components/terminal/<name>-view.tsx` (+ split files) → 2) add id to `View` union + `NAV_GROUPS` in `app-shell.tsx` (+ `MOBILE_VIEWS` if phone-allowed; add a `viewLabel` entry if not a nav view) → 3) `React.lazy` import + render case in `page.tsx` (+ `HASH_VIEWS` entry for `#/<name>` deep links; navigation goes through `go()`/`pushCurrent()` so Back history works automatically) → 4) fetch only via `/api/...`; reuse ViewHeader/TerminalTable/ui-bits/panel-bits/LazyBoundary; honest empty states mandatory → 5) desktop+tablet only (R7).

**Recipe — add a DB field:** 1) edit `prisma/schema.prisma` (primitives only, no lists) → 2) `bun run db:generate` + `bun run db:push` → 3) `bun scripts/make-schema-template.ts` → 4) update the model's writers (market-data fetcher/service) + readers (engine/service/view types) + tests → 5) regen wiring map → 6) update §10 of this file.

**Recipe — add a data source/fetcher:** 1) `src/lib/market-data/<source>.ts` (http.ts + verification-service R9) → 2) document in `data-source-directory.ts` → 3) field-planning in `source-registry.ts` → 4) schedule lane in `boot-arms.ts` via slot-scheduler → 5) mirror test `tests/lib/<source>.test.ts` → 6) regen wiring map.

**Recipe — change masters' rules:** masters-canon.ts is the single source: owner-approved edits go into `masters-canon.ts` directly, keeping item ids + provenance; drift gate `tests/engine/masters-canon.test.ts` must stay green; engine rows cite item ids.

**Recipe — release:** bump version triangle (package.json, tauri.conf.json, Cargo.toml, Cargo.lock) → tests + tsc + lint green → `bun scripts/build-release-zip.ts` → `version-sync` + `rollback-check` → session log in `log/` → commit.

---

## §20 Change impact map

**If you change X, you must also update Y:**

| Change X | Must also update Y |
|---|---|
| `prisma/schema.prisma` (field/model) | `db:generate` + `db:push` · `make-schema-template.ts` · every writer (market-data fetchers/services) and reader (engines/services/view types) · mirror tests · WIRING-MAP §5 (regen) · §10 here |
| An engine's math | `tests/engine/<name>.test.ts` (hand-derived answers) · `formula-audit.ts` if formula-bearing · ENGINE_REGISTRY_VERSION bump (R6) · self-heal check if pipeline · README registry pin + registry/engine-refresh tests · §7.6 here |
| `registry.ts` (add/remove/entry change) | ENGINE_REGISTRY_VERSION · registry.test.ts + engine-refresh.test.ts counts · README registry line · regen wiring map · §0/§7.6 here |
| An API route (path/methods/shape) | every view that fetches it (grep `/api/<name>`) · `tests/api/<name>-api.test.ts` · regen wiring map (§2 rows) · §9.1 here · api-smoke expectations |
| `page.tsx` view wiring | `app-shell.tsx` View union/NAV_GROUPS/viewLabel · lazy import + render case · HASH_VIEWS for deep links · nav-history pushes (new navigation must call `pushCurrent`) · MOBILE_VIEWS · e2e specs touching navigation · §8 here |
| `app-shell.tsx` header/sidebar | `page.tsx` prop wiring · brand tests (R11) if new user-visible surface · §7.3/§14 here |
| A view component's props | its parent (page.tsx or the view that hosts it) · split files (-types/-sections/-helpers) · e2e if golden-path |
| `market-data/<source>.ts` | `data-source-directory.ts` (57-source table) · `source-registry.ts` field planning · boot-arms lane if scheduled · mirror test · regen wiring map (§6 counts) · §7.7 here |
| masters-canon.ts + lt-books-canon.ts | masters-canon.test.ts (counts/uniqueness/whitelist — pins 1645 total, Greenblatt 375, Halan 485 with the merge pins 389/81/15) + lt-books-canon.test.ts (44+23 counts, the 329-entry crosscheck ledger with 243/84/2, the verbatim book numbers, the principles extension 203/69, the 320-item rulebook with 48 measured) · swing-patterns.ts constants (MINERVINI_DOC_* + MINERVINI_STRUCTURE_RULES) + swing-patterns.test.ts pins · shortterm-greenblatt-rules.ts GREENBLATT_ST_STRUCTURE_RULES + shortterm-ai-engine.ts family classification/rulebook stats (the Greenblatt side) · formula-audit.ts minerviniCanon + joelGreenblatt checks (375 principles partition) · joel-greenblatt.test.ts canon coverage law · swing-ai-engine.ts family classification + rulebook stats · investor-rules/mf-investor-scores cite law · self-heal swing-minervini-rulebook + shortterm-greenblatt-rulebook probes · README canon line · §1/§13 here |
| tauri.conf.json / Cargo.toml version | package.json + Cargo.lock + public zip name (version-sync gate) · rollback-check · §0 here |
| package.json dependency | bun.lock (bun install) · lint/tsc/tests re-run · README commands table if script changed · §2 here |
| Any file added/renamed/deleted | regen WIRING-MAP (`--check`) · code-links refresh (runtime) · THIS file (§4 tree + §7 tables + §0 header) — task is NOT complete until done (AGENTS.md R28) |
| `db/schema-template.db` regeneration | zip build (fresh installs copy it) · rollback-check D |
| Release zip | `.sha256` sidecar · version-sync · rollback-check · log/ session entry (R3) · never zip `log/` inside it |
| tests/preload.ts / bunfig.toml | all three suites re-run (throwaway DB guarantee) |
| globals.css tokens | every component using the token (grep) · both themes visually (screenshot into .ui-review, then delete — R7) · §14 here |

---

## §21 Quick task lookup

| Task | Open these first |
|---|---|
| Back button / navigation history | `src/app/page.tsx` (NavLoc, navHistory, goBack, pushCurrent, trim effect) · `src/components/terminal/app-shell.tsx` (Back button, viewLabel, Alt+←) |
| A view doesn't load / crashes | that view file + `lazy-boundary.tsx` + the route it fetches + `error.tsx` |
| Screener filters wrong | `page.tsx` filters state → `/api/screen` route → `screener-universe.ts` (sanitizer) → `engine/index.ts applyFilters` |
| Dossier (company page) wrong number | `/api/companies/[id]` → `analytics-service.ts` → the engine in §7.6 by topic → its test |
| Scores look wrong | `ii-score/quality-score/compounder-score/score-ensemble` + `scoring-honesty.ts` + `sector-relative-score.ts` (anchoring) |
| Predictions / accuracy | `forward-prediction.ts` + `prediction-accuracy.ts` + `/api/prediction*` + `walk-forward-service.ts` |
| Portfolio / holdings / sell math | `portfolio-service.ts` + `trade-ledger-service.ts` + `engine/indian-tax.ts` + `/api/holdings/[id]/sell` |
| Paper trading | `engine/paper-trading.ts` + `lib/paper-trading-service.ts` + `/api/paper-trading` + `paper-trading-view.tsx` |
| Mutual funds | `engine/mutual-fund.ts` + `mf-investor-scores.ts` + `engine/mutual-fund-halan-rules.ts` + `engine/mutual-fund-ai-engine.ts` + `mutual-fund-ai-service.ts` + `market-data/mutual-fund-tracker.ts` + `/api/mutual-funds*` + `/api/mutual-fund-ai` |
| Swing signals / the Minervini rulebook | `engine/swing-patterns.ts` + `engine/swing-minervini-rules.ts` + `engine/swing-ai-engine.ts` + `engine/masters-canon.ts` (MINERVINI_CANON) + `brain-service.ts` (the swing loop) + `swing-ai-service.ts`/`swing-automated-signal.ts` (the shared input builder) + `/api/swing-ai` + `signals-view.tsx` + tests `tests/engine/swing-*.test.ts` |
| Short-term signals / the Greenblatt rulebook | `engine/shortterm-greenblatt-rules.ts` + `engine/shortterm-ai-engine.ts` + `engine/masters-canon.ts` (GREENBLATT_CANON ST slice) + `engine/joel-greenblatt.ts` (the LT dossier side) + `shortterm-ai-service.ts` (the shared input builder + situations board + the V1.1.68 long-term quality overlay from lt-ai-service) + `/api/shortterm-ai` + `signal-ledger-service.ts` (kind SHORT_TERM + persistShortTermReads) + `signals-view.tsx` (the Short-term tab) + tests `tests/engine/shortterm-*.test.ts` + `tests/api/shortterm-ai-api.test.ts` |
| Long-term AI rulebook / the two-book canon | `engine/lt-books-canon.ts` (the 67 new items + the 329-entry crosscheck ledger) + `engine/longterm-ai-engine.ts` (the deep read + the best-stock crosscheck) + `engine/peter-lynch.ts` + `engine/saurabh-mukherjea.ts` (the principles extension) + `lt-ai-service.ts` (the input builders + the candidates board) + `/api/longterm-ai` + `signal-ledger-service.ts` (persistLongTermReads + AI_CONFIRM module LONG_TERM) + `self-heal-service.ts` (the longterm-ai-rulebook probe) + `lt-ai-card.tsx` + `signals-view.tsx` (the Long-term tab) + `best-stocks-view.tsx` + `stock-detail-view.tsx` + tests `tests/engine/lt-books-canon.test.ts` + `tests/engine/longterm-ai-engine.test.ts` + `tests/api/longterm-ai-api.test.ts` + the updated `tests/engine/peter-lynch.test.ts` / `saurabh-mukherjea.test.ts` / `formula-audit.test.ts` pins |
| Mutual fund signals / the Halan rulebook (the money box) | `engine/mutual-fund-halan-rules.ts` + `engine/mutual-fund-ai-engine.ts` + `engine/masters-canon.ts` (HALAN_CANON 485-item MF slice) + `engine/mf-investor-scores.ts` (the hygiene rows) + `mutual-fund-ai-service.ts` (the shared loader + board + input builders) + `/api/mutual-fund-ai` (GET board/deep read + POST validateBest) + `/api/mutual-funds/best` (halanFit per pick) + `signal-ledger-service.ts` (kind MUTUAL_FUND + persistMutualFundReads) + `signals-view.tsx` (the Funds tab) + `best-funds-panel.tsx` (the fit badge) + tests `tests/engine/mutual-fund-*.test.ts` + `tests/api/mutual-fund-ai-api.test.ts` |
| AI confirmation over automated signals | `engine/ai-signal-confirmation.ts` + `swing-automated-signal.ts` + `swing-ai-service.ts` + `shortterm-ai-service.ts` + `/api/ai-confirmations` + `signal-ledger-service.ts` (kind AI_CONFIRM + persistAiConfirmations) + `signals-view.tsx` (the confirmation panel + per-card blocks) + tests `tests/engine/ai-signal-confirmation.test.ts` + `tests/api/ai-confirmations-api.test.ts` |
| The rolling 12-year history window | `market-data/history-cap.ts` (the cap + prune) + `mf-nav-backfill.ts` (the NAV pre-write filter) + `yahoo.ts` + `deep-history.ts` + `index-valuation-history.ts` (fetch caps) + `continuous-sweep-service.ts` (the prune heartbeat) + tests `tests/lib/history-cap.test.ts` |
| The release zip / Windows CI packaging | `scripts/build-release-zip.ts` (fflate + node:crypto — no external zip) + `.github/workflows/build-windows*.yml` (inline-JSON --config) + `scripts/version-sync.ts` |
| Goal / Sankalp | `engine/goal-math.ts` + `goal-service.ts` + `/api/goal` + `sankalp-view*.tsx` |
| Data not arriving | `http.ts` (circuit breaker) → the source fetcher in §7.7 → `verification-service.ts` (rejects) → System Health view → `self-heal-service.ts` |
| AI features | `lib/ai/universal.ts` + `app-settings.ts` (`.z-ai-config` + the DB key row fallback) + API-KEYS.md |
| Theme / styling | `globals.css` (tokens) + the component's classes + §14 recipes |
| Admin routes 403 | `lib/admin-gate.ts` + env `CP_INVEST_ADMIN_TOKEN` |
| Boot / schedulers | `instrumentation.ts` → `boot-arms.ts` → the lane file (§5 lane list) |
| Zip / version problems | `scripts/version-sync.ts` + `rollback-check.sh` + `build-release-zip.ts` |
| CI / Windows build | `.github/workflows/build-windows.yml` + `scripts/assemble-desktop.mjs` + `src-tauri/build.rs` |
| Wiring / "what uses this file" | `/api/code-links` (runtime graph) + WIRING-MAP.md §2/§4 |
| Tests failing | the mirror test (naming law §7.13) + `tests/preload.ts` context |

---

## §22 Known issues, TODOs & tech debt

- **Open items right now: 0.** Everything ever listed here has been fixed and verified. Resolved entries are deleted from this section once verified — the fix history lives in `git log` and the `log/` session entries — so this section only ever lists what is still open.
- **TODO/FIXME/HACK comments: 0** (R27 forbids comments; verified by grep across src/scripts/src-tauri).
- **Coffee-can naming boundary (V1.1.59, deliberate):** every user-visible label/verdict now reads "Saurabh Mukherjea" (statuses `SAURABH MUKHERJEA PASS`, classification "Saurabh Mukherjea Candidate", strict mode "STRICT SAURABH MUKHERJEA"); internal ids that ride STORED data keep the `coffee-can`/`coffeeCan` spelling for stability — portfolio `type` values, the registry row id + master-evidence/snapshot/changelog kinds + pillar category key, the rule-group key `coffee-can` + `CoffeeCanRuleConfig`, `CoffeeCanResult`/`coffeeCan` TypeScript field names, legacy `coffee-can-backup-*` filenames, and the `com.coffeecan.terminal` one-time migration in lib.rs. Book-title citations ("Coffee Can Investing pp. 49, 221") stay verbatim.
- **Lib network tests are environmental** — green on the owner's machine, rate-limited in sandboxes (`SANDBOX_NO_NET`).
- **e2e fixtures**: `tests/e2e/fixtures/` seeded by global-setup (RELIANCE demo tape) — do not point e2e at a real DB.
- **Sandbox-only folders** (`§7.15`) must never be treated as app code or shipped.

