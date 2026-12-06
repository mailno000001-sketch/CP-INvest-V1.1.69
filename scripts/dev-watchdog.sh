#!/bin/bash
cd /home/z/my-project

ROUTES=(
  "/"
  "/api/boot-arms"
)

avail_mb() {
  awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo
}

warm() {
  for r in "${ROUTES[@]}"; do
    local a
    a=$(avail_mb)
    if [ "$a" -lt 500 ]; then
      echo "$(date -u +%FT%TZ) watchdog: pre-warm paused (MemAvailable ${a}MB < 500MB) — resuming next loop" >> /home/z/my-project/.dev-watchdog.log
      return 1
    fi
    local method="GET"
    curl -s -o /dev/null --max-time 90 -X "$method" "http://localhost:3000${r}" -H "Content-Type: application/json" -d "{}"
    sleep 3
  done
  echo "$(date -u +%FT%TZ) watchdog: pre-warm complete (${#ROUTES[@]} routes)" >> /home/z/my-project/.dev-watchdog.log
  return 0
}

WARMED=0
LAST_LAUNCH=0
while true; do
  if ! curl -s -o /dev/null --max-time 10 http://localhost:3000/; then
    NOW=$(date +%s)
    if [ $((NOW - LAST_LAUNCH)) -lt 90 ]; then
      sleep 10
      continue
    fi
    echo "$(date -u +%FT%TZ) watchdog: server down — relaunching" >> /home/z/my-project/.dev-watchdog.log
    WARMED=0
    LAST_LAUNCH=$NOW
    CP_INVEST_BOOT_ARMS=0 setsid bun run dev < /dev/null > /dev/null 2>&1 &
    sleep 45
  elif [ "$WARMED" -ne 1 ]; then
    warm && WARMED=1
  fi
  sleep 10
done
