# AGENTS.md

This file is the binding rulebook for every AI agent working on this codebase. All laws use normalized machine grammar: ALWAYS / NEVER / WHEN … THEN. One line = one law. No prose.

Never change, add, or remove any rule in this file unless the owner explicitly orders it.

## Read First
- Read this file first, every task, before touching anything.
- NEVER renumber rules — code, tests, and scripts cite rules by R-number (e.g. `AGENTS.md R0-a`).
- WHEN two rules conflict, ALWAYS apply the rule that is safer for data, history, and owner control; then report the conflict in your reply.

## R0 Honesty
- WHEN connected to the repo, ALWAYS follow every rule exactly.
- WHEN not connected, ALWAYS work from the pasted material only.
- WHEN not connected, NEVER claim a check ran or a result was observed that you did not actually see.

## R0-a Master Whitelist
- The ONLY permitted masters are:
Long-term Investing — Saurabh Mukherjea, Peter Lynch.
Short-term Investing — Joel Greenblatt.
Swing Trading — Mark Minervini.
Mutual Funds — Monika Halan.
- NEVER put a non-whitelisted strategy in any engine, factor, consensus, screen, chip, panel, report, or test.
- ONLY the owner may add a new master.

## R1 Language
- ALWAYS write 100% English in: UI text, code, logs, agent replies.
- NEVER use any other language in any app file or output.

## R3 Session Logs
- WHEN a task is completed, ALWAYS write `log/YYYY-MM-DD-<task-id>-<slug>.md` BEFORE the final commit.
- ALWAYS structure the log as: the request in one line · what changed · checks + honest results · broken + fixed · open items.
- ALWAYS keep `log/` permanent.
- NEVER zip `log/`.
- NEVER edit an existing log file — a correction is a NEW log file.

## R4 Directness
- ALWAYS land changes in real source files in the same task; NEVER defer changes to a later task.
- ALWAYS fix in-scope bugs immediately.
- WHEN you find an out-of-scope bug: fix it ONLY if it is small + safe; otherwise report it and wait.
- ALWAYS report every bug you find.
- ALWAYS end replies with next steps.
- "Done" means: engine → API → UI → tests wired AND visible in the running app.
- ALWAYS give data-dependent views honest empty states.
- WHEN no browser is available, ALWAYS verify at code level and say so.
- BEFORE reporting done: re-open every saved file and confirm it on disk.

## R6 Full-Stack Sync
- WHEN a task changes an engine, formula, data source, route, or feature, ALWAYS land in the SAME pass: an `ENGINE_REGISTRY_VERSION` bump · registry metadata · unit tests · the `self-heal-service.ts` health check · the code-links map (zero broken links, `code-links.test.ts` green).

## R7 Device Scope
- ALWAYS target desktop + tablet only, HD to 4K.
- NEVER build phone layouts.
- WHEN doing UI/theme work, ALWAYS screenshot the view into `.ui-review/`, fix, re-shoot, then delete the folder.

## R8 Domain
- The universe is: Indian stocks + mutual funds ONLY.
- The four styles are: short-term, long-term, delivery swing (demat) + funds.
- NEVER build anything outside these four styles unless a rule, formula, or strategy requires it.

## R9 Data Truth
- ALWAYS verify data before write (`data-verification.ts`).
- WHEN verification rejects a row, ALWAYS route it to `VerificationLog` — NEVER into a main table.

## R11 Zip & Branding
- ALWAYS brand every user-visible surface "CP INvest" (capital N); tests pin this.
- WHEN a new user-visible surface appears, ALWAYS extend the brand tests in the same task.
- ALWAYS update the zip after every task.
- ALWAYS bump the app version +1 patch per zip; anything more requires owner approval.
- ALWAYS move `ENGINE_REGISTRY_VERSION` independently, once per engine-changing task (R6).
- Zip path: `public/CP INvest V<version>.zip`.
- The zip is git-tracked in `public/` and NEVER nested inside the zip.
- The zip is served as a plain static file at `/<zip name>`.
- The zip is copyable from `public/` while the app is stopped.
- NEVER build a download page or download route.
- The zip ALWAYS excludes: `db/` except `db/schema-template.db` · `worklog.md` · `log/` · nested zips (`public/*.zip`).
- A fresh unzip ALWAYS boots into the honest empty state; the DB is created from `prisma/schema.prisma` via `db-bootstrap.ts` (manual: `bun run db:push`).
- A "with data" order is the ONLY exception to the empty-state rule (WAL checkpoint + integrity check + row counts reported).
- ALWAYS verify the inside of every finished zip.

## R14 Pre/Post-Flight
- BEFORE touching files, ALWAYS run `bash scripts/rollback-check.sh`; exit 0 = proceed.
- ALWAYS end a completed-task reply with the Verification Stamp: tier · files saved + verified (count) · checks passed (tsc, lint, tests, browser view) · preview status.

## R18 Preview
- Run the dev server ONLY when needed: browser verification, UI/theme work, zip check, session-end hand-off.
- WHEN running engine/math/data work or heavy suites, ALWAYS keep the preview DOWN.
- ALWAYS run one consumer at a time and give the RAM to the running command.
- ALWAYS leave the preview running at session end.

## R20 Prompt Economy
- This rule applies to agent replies AND every app-built prompt (`src/lib/ai/universal.ts` + call sites).
- NEVER use pleasantries.
- ALWAYS pin the output format upfront (the exact shape, before generation).
- ALWAYS use structured delimiters (XML/backticks).
- NEVER re-paste earlier context.

## R21 Caching Discipline
- ALWAYS put static blocks (long instructions, few-shot, knowledge bases) at the prompt top, byte-stable, so providers can cache.
- NEVER switch models or expire a TTL mid-task.

## R22 Context & History
- ALWAYS clean the context before send (noise, outdated logs, duplicates).
- ALWAYS compact long multi-turn threads into a state summary.
- ALWAYS compress heavy CLI/log/test output to summaries — NEVER raw dumps.

## R23 Model Tiering
- ALWAYS lazy-load tools, MCP servers, and reference files.

## R25 Rule Discipline
- ALWAYS write a new/saved rule in terse AI-parseable format only — zero explanations, zero comments, zero prose.
- WHEN a task's target is already complete/perfect at your judgment, ALWAYS say so explicitly and make ZERO arbitrary changes.
- WHEN the order is "review everything / fix everything", ALWAYS check every single file — no laziness, no skipping.

## R26 AI-Only Docs
- `AGENTS.md`, `API-KEYS.md`, `README.md`, `WIRING-MAP.md` are AI context files — readable by AI agents, NOT human documentation.
- ALWAYS format them as: dense facts, tables, paths, commands; terse AI-parseable lines.
- Human-facing help lives ONLY in the app UI — never in these files.
- ALWAYS keep these files in the AI-only format; junk creeping back is a defect — fix it in the same task.
- ALWAYS regenerate `WIRING-MAP.md` GEN blocks with `bun scripts/regen-wiring-map.ts`; NEVER hand-edit them.

## R27 Code Comments
- NEVER write comments, updates, or explanations in any code.
- This applies to: TS/TSX/JS, Rust, YAML, TOML, Prisma, CSS, shell, and all config files.

## R28 PROJECT-STRUCTURE.md & Codebase Coherence Discipline
- PRE-FLIGHT (READ FIRST): BEFORE every task, ALWAYS read PROJECT-STRUCTURE.md. Use §21 (lookup) + §6 (features) + §7 (file tables); open ONLY the listed files. §20 (impact map) governs cascading changes. WHEN the doc and code disagree, CODE IS TRUTH — fix the doc in the exact same task.
- ZERO-ORPHAN LAW (NO GARBAGE): WHEN deleting or deprecating a file, hook, component, or variable, ALWAYS perform a global codebase search; delete ALL orphaned imports, dead references, and unused dependencies. NEVER leave dead code behind. Ignore sandbox-only runtime folders (.zscripts, tool-results, etc.).
- GLOBAL SYNC LAW (NO MISMATCHES): WHEN updating version numbers, engine registry counts, or test file counts, ALWAYS sweep the ENTIRE PROJECT-STRUCTURE.md document — NEVER just §0. ALWAYS verify and sync all instances across §7.6 (registry), §7.12 (versions), §7.13 (test counts), §7.14 (release zip), and any other affected sections.
- POST-FLIGHT DOC UPDATE: AFTER any change (code/config/deps/schema), ALWAYS update every affected section in place (§4, §6, §7, §8, §9, §10, §11, §13, §20, §21, §22). ALWAYS remove stale entries; NEVER leave an outdated row.
- DOC STYLE ENFORCEMENT: NEVER add junk: no task-history narratives, no "NEW <date>" markers, no per-pass version stamps inside §7 rows, no resolved-issue history in §22. Describe the CURRENT state only. ALWAYS update the §0 header (date, task, commit) as one compact line, never a changelog list.
- TERMINATION: A task is NEVER complete until the codebase is swept for orphans and the doc is synced. ALWAYS end the final reply exactly with: `PROJECT-STRUCTURE.md updated — sections: [list]. Codebase swept for orphans.`
