#!/bin/bash
cd /home/z/my-project

ROUTES=(
  "api/goal"
  "api/research"
  "api/live/sync"
  "api/alerts"
  "api/risk/portfolio"
  "api/signals/ledger?limit=1"
  "api/regime-snapshot"
  "api/overview"
  "api/watchlist"
  "api/data-freshness"
  "api/settings"
  "api/math-audit"
  "api/exit-signals"
  "api/corporate-actions?days=1095"
  "api/meta"
  "api/brain"
  "api/sankalp"
  "api/methodology"
  "api/engines"
  "api/corporate-intel"
  "api/mutual-funds"
  "api/prediction-accuracy"
)

MAX_ROUNDS=${1:-14}

start_server() {
  (nohup bun run dev > /dev/null 2>&1 &)
  for i in $(seq 1 30); do
    sleep 3
    if curl -s -m 60 -o /dev/null http://localhost:3000/api/boot-arms 2>/dev/null; then
      sleep 2
      return 0
    fi
    if ! ps aux | grep -q "[n]ext-server"; then
      (nohup bun run dev > /dev/null 2>&1 &)
    fi
  done
  return 1
}

for round in $(seq 1 "$MAX_ROUNDS"); do
  echo "=== ROUND $round ==="
  start_server || { echo "server failed to start"; continue; }
  served=0
  for ep in "${ROUTES[@]}"; do
    code=$(curl -s -m 240 -o /dev/null -w "%{http_code}" "http://localhost:3000/$ep" 2>/dev/null)
    if [ "$code" = "000" ]; then
      echo "  DIED on: $ep"
      break
    fi
    served=$((served + 1))
  done
  echo "  served $served / ${#ROUTES[@]} routes this round"
  if [ "$served" -eq "${#ROUTES[@]}" ]; then
    echo "ALL ROUTES WARM — server stable with the full hot set cached"
    exit 0
  fi
  pkill -9 -f "next dev" 2>/dev/null
  pkill -9 -f "next-server" 2>/dev/null
  sleep 4
done
echo "warm-up incomplete after $MAX_ROUNDS rounds"
exit 1
