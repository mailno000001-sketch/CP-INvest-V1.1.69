#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."

fail=0
line() { printf '  %-10s %s\n' "$1" "$2"; }

pkg=$(rg -o -m1 '"version": "[0-9.]+"' package.json | rg -o '[0-9]+\.[0-9]+\.[0-9]+')
tauri=$(rg -o -m1 '"version": "[0-9.]+"' src-tauri/tauri.conf.json | rg -o '[0-9]+\.[0-9]+\.[0-9]+')
zipv=$(ls public/ 2>/dev/null | rg -o 'V[0-9]+\.[0-9]+\.[0-9]+' | tr -d 'V' | sort -uV | tail -n1)

echo "A. Version triangle  (package.json · tauri.conf.json · public/ zip)"
line "package:" "v${pkg:-NOT FOUND}"
line "tauri:" "v${tauri:-NOT FOUND}"
if [ -n "$zipv" ]; then line "zip:" "v$zipv"; else line "zip:" "(no zip in public/)"; fi

if [ -z "$pkg" ] || [ -z "$tauri" ]; then
  echo "  ✗ a version could not be read — broken checkout? Investigate before any work."
  fail=1
elif [ "$pkg" != "$tauri" ]; then
  echo "  ✗ DRIFT: package.json ($pkg) / tauri.conf.json ($tauri) disagree."
  fail=1
elif [ -z "$zipv" ]; then
  echo "  ! repo is v$pkg but public/ has no zip — fine before the first release, suspicious after one."
elif [ "$pkg" != "$zipv" ] && [ "$(printf '%s\n%s\n' "$zipv" "$pkg" | sort -V | head -1)" = "$pkg" ]; then
  echo "  ✗ DRIFT: repo says v$pkg but public/ carries v$zipv — a restore likely rolled the repo back."
  echo "    Recover from the zip — never re-do the work."
  fail=1
elif [ "$pkg" != "$zipv" ]; then
  echo "  ! repo is AHEAD of the public zip (v$pkg > v$zipv) — normal mid-task; rebuild the zip before finishing."
else
  echo "  ✓ consistent at v$pkg"
fi
echo

reg=$(rg -o -m1 'ENGINE_REGISTRY_VERSION = "[0-9.]+"' src/lib/engine/registry.ts | rg -o '[0-9]+\.[0-9]+\.[0-9]+')
readme_regs=$(rg -o -i -m1 'engine registry [0-9]+\.[0-9]+\.[0-9]+' README.md 2>/dev/null | rg -o '[0-9]+\.[0-9]+\.[0-9]+' | sort -u)
readme_count=$(printf '%s\n' "$readme_regs" | rg -c '.' 2>/dev/null || true)

echo "B. Engine registry vs README"
if [ -z "$reg" ]; then
  echo "  ✗ ENGINE_REGISTRY_VERSION not found in src/lib/engine/registry.ts"
  fail=1
elif [ "$readme_count" = "1" ] && printf '%s' "$readme_regs" | rg -qx "$reg"; then
  echo "  ✓ README matches registry $reg"
else
  echo "  ✗ DRIFT: registry is $reg, README says: ${readme_regs//$'\n'/ }${readme_regs:+ }— sync the docs (AGENTS.md R28) or recover from the zip — never re-do the work."
  fail=1
fi
echo

echo "C. Session-log presence + commit status (worklog.md legacy · log/ R3)"
fresh_unzip=0
if [ -e worklog.md ] || ls log/*.md >/dev/null 2>&1; then
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if { git status --porcelain worklog.md 2>/dev/null; git status --porcelain log/ 2>/dev/null; } | rg -q '.'; then
      echo "  ! session logs have uncommitted additions — expected mid-task; at session start it means"
      echo "    the last task never committed (AGENTS.md R4 — land + commit every green task unit)."
    else
      echo "  ✓ session logs present + fully committed"
    fi
  else
    echo "  ! git unavailable — cannot verify session-log commit status"
  fi
elif [ ! -d .git ] && [ ! -e db/custom.db ]; then
  echo "  ! no session logs (worklog.md · log/) and no .git / db/custom.db — fresh"
  echo "    release-zip extraction signature (zips never carry them, R11): the EXPECTED"
  echo "    post-restore state, not a rollback. Proceed; write this task's record into"
  echo "    log/ (R3)."
  fresh_unzip=1
else
  echo "  ✗ session logs MISSING while .git or db/custom.db survive — the 2026-10-20"
  echo "    restore-loss signature (the pre-2026-11-03 Check C false-passed on exactly"
  echo "    this state). Recover per the OD6 reconstruction header before"
  echo "    any work."
  fail=1
fi
echo

echo "D. Release zip integrity (public/)"
found=0
for z in public/*.zip; do
  [ -e "$z" ] || continue
  found=1
  side="$z.sha256"
  if [ ! -e "$side" ]; then
    echo "  ✗ $(basename "$z") has no .sha256 sidecar"
    fail=1
  elif (cd "$(dirname "$z")" && sha256sum -c "$(basename "$side")" --quiet) >/dev/null 2>&1; then
    echo "  ✓ $(basename "$z") matches its sidecar"
  else
    echo "  ✗ $(basename "$z") hash mismatch vs sidecar — the zip is corrupt or tampered"
    fail=1
  fi
done
[ "$found" = "1" ] || echo "  ! no zips in public/ (fine before the first release)"
echo

echo "E. Recovery anchors"
lastcommit=$(git log -1 --format='%h %cd %s' --date=format:'%Y-%m-%d %H:%M' 2>/dev/null)
lasttask=$( { rg -o '^Task ID: .+' worklog.md 2>/dev/null; rg -o '^Task ID: .+' log/*.md 2>/dev/null; } | tail -n1)
line "git:" "${lastcommit:-no commits found}"
line "worklog:" "${lasttask:-no Task ID entries}"
echo

if [ "$fail" = "0" ]; then
  if [ "$fresh_unzip" = "1" ]; then
    echo "RESULT: ✓ consistent (fresh zip-extraction state, not a rollback) — proceed (Rule 14)."
  else
    echo "RESULT: ✓ consistent — no rollback signature. Proceed with the task (Rule 14)."
  fi
  exit 0
else
  echo "RESULT: ✗ DRIFT DETECTED — a sandbox restore likely rolled the repo back."
  echo "  STOP. Recover by diffing against git history and the public/ release zip first,"
  echo "  restore the newer state, re-verify, and tell the owner in plain words."
  exit 1
fi
