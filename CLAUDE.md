# CLAUDE.md

Read `AGENTS.md` first — it is the binding rulebook; rules are cited by R-number below.

## PROJECT-STRUCTURE.md rule (mandatory for every task)

**Before starting any task:**
1. Read `PROJECT-STRUCTURE.md` first.
2. Use its Quick task lookup (§21), Features (§6) and File-by-file reference (§7) to find exactly which files are involved. Open only those files instead of exploring the whole codebase.
3. Check the Change impact map (§20) to see what else your change will affect.
4. If the document and the code disagree, the code is the truth. Fix the document as part of your task.

**After completing any task or change** (this includes code, config, dependencies, schema, and any file added, renamed or deleted):
1. Update every affected section of `PROJECT-STRUCTURE.md` in place: directory tree (§4), file-by-file reference (§7), features (§6), routes/screens (§8), API (§9), data layer (§10), state (§11), business rules (§13), impact map (§20), quick lookup (§21) and known issues (§22) — whichever apply.
2. Remove or correct stale information such as deleted files, renamed functions and changed fields. Never leave outdated entries.
3. Update the header (§0 — date, task, commit hash) as one compact line. History lives in `git log` + `log/`; never add junk to the doc.
4. A task is NOT complete until this file is updated. End your final message with: `PROJECT-STRUCTURE.md updated — sections: [list]`.

(AGENTS.md R28 is the binding form of this rule.)

## Orientation shortcuts

- What the app is, the layer map, the boot chain: PROJECT-STRUCTURE.md §1 and §5.
- Commands and env vars: §3 (README.md carries the same in AI-only density).
- House laws that override convenience: AGENTS.md R0-a (master whitelist), R1 (English), R6 (full-stack sync), R7 (desktop+tablet only), R9 (verify before write), R11 (brand + zip per task), R14 (pre/post-flight), R27 (no code comments), R28 (this rule).
