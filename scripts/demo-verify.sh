#!/usr/bin/env bash
# Runs the demo from a clean reset N times in a row: reset the world, then every UI journey (phases 1-7).
# Needs the API (DEMO_MODE=true, DATABASE_URL_OWNER set) and the web app running.
set -u
N="${1:-5}"; API="${API:-http://localhost:4000}"; fail=0
for i in $(seq 1 "$N"); do
  t0=$(date +%s)
  r=$(curl -s -X POST "$API/v1/demo/reset") || { echo "run $i: reset failed"; exit 1; }
  echo "run $i: reset $r"
  for p in 1 2 3 4 5 6 7; do
    if ! out=$(node "e2e/phase$p.cjs" 2>&1); then echo "run $i: phase $p FAILED"; echo "$out" | tail -15; fail=1; break; fi
  done
  [ "$fail" = 1 ] && exit 1
  echo "run $i: all phases passed in $(( $(date +%s) - t0 ))s"
done
echo "DEMO VERIFIED: $N clean runs in a row"
