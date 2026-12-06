#!/bin/bash
cd /home/z/my-project || exit 1
mkdir -p log

LOCK="log/dev-daemon.lock"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "$(date -u +%FT%TZ) daemon: another instance already holds the lock — exiting (single-instance rule)"
  exit 0
fi

log() { echo "$(date -u +%FT%TZ) daemon: $*"; }

port_up() { timeout 3 bash -c '</dev/tcp/127.0.0.1/3000' 2>/dev/null; }

start_server() {

  pkill -f "next dev" 2>/dev/null
  pkill -f "next-server" 2>/dev/null
  pkill -f "bun run dev" 2>/dev/null
  sleep 1
  rm -f .next/dev-server.lock

  oom_at=$(dmesg 2>/dev/null | rg -i "killed process" | rg "next-server" | tail -1 | rg -o '^\[\s*[0-9]+' | rg -o '[0-9]+')
  if [ -n "$oom_at" ]; then
    now_up=$(cut -d' ' -f1 /proc/uptime 2>/dev/null | cut -d. -f1)
    if [ $(( now_up - oom_at )) -lt 600 ]; then
      log "fresh OOM-kill of next-server (uptime ${oom_at}s) — wiping .next (corruption guard)"
      rm -rf .next

      touch log/.skip-prewarm-once
    fi
  fi

  MARKET_DATA_HTTP_CIRCUIT_THRESHOLD=3 \
  MARKET_DATA_HTTP_CIRCUIT_COOLDOWN_MS=300000 \
  MARKET_DATA_CACHE_MAX_MB=96 \
  setsid bun run dev </dev/null >/dev/null 2>&1 9>&- &
  log "server launched — waiting for port 3000 (max 150s)"
  for _ in $(seq 1 75); do
    if port_up; then
      log "port 3000 is UP"
      prewarm_once
      return 0
    fi
    sleep 2
  done
  log "server FAILED to come up within 150s"
  return 1
}

prewarm_once() {

  if [ -f log/.skip-prewarm-once ]; then
    rm -f log/.skip-prewarm-once
    echo "$(date -u +%FT%TZ) pre-warm SKIPPED once (post-OOM-wipe boot — cold compiles go on-demand so the 4GB host survives)" >> log/prewarm.log
    return 0
  fi

  local marker="log/.prewarm-$(date -u +%Y%m%dT%H%M%S)-$$"
  [ -f "$marker" ] && return 0
  touch "$marker"
  (
    sleep 20
    for path in "/" "/api/overview" "/api/companies" "/api/alerts" \
                "/api/settings" "/api/research" "/api/watchlist" "/api/goal" \
                "/api/risk/portfolio" "/api/exit-signals" \
                "/api/signals/ledger?limit=1" "/api/regime-snapshot" \
                "/api/brain" "/api/meta" "/api/data-sources"; do

      avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 9999)
      if [ "$avail" -lt 450 ]; then
        echo "$(date -u +%FT%TZ) pre-warm paused: ${avail}MB available (<450MB) — remaining routes compile on demand" >> log/prewarm.log
        break
      fi
      curl -s -o /dev/null --max-time 60 -w "%{http_code} %{time_total}s %{url_effective}\n" \
        "http://127.0.0.1:3000${path}" >> log/prewarm.log 2>/dev/null
      sleep 2
    done
    echo "$(date -u +%FT%TZ) pre-warm pass complete" >> log/prewarm.log
  ) </dev/null >/dev/null 2>&1 9>&- &
}

FAILS=0
log "daemon started (pid $$, lock: $LOCK)"

while true; do
  if port_up; then
    FAILS=0
  else
    FAILS=$((FAILS + 1))
    log "port 3000 down — consecutive failure ${FAILS}"
    if start_server; then
      FAILS=0
    elif [ "$FAILS" -ge 3 ]; then
      log "3 consecutive failed boots — wiping .next (known Turbopack stale-cache panic) and retrying next cycle"
      rm -rf .next
      FAILS=0
    fi
  fi
  sleep 10
done
