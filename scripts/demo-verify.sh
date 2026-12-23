#!/usr/bin/env bash
# Runs the demo from a clean reset N times in a row: reset the world, then every UI journey (phases 1-7 and core releases 1 to 4).
# Needs the web app running, and the API with DEMO_MODE=true, DEMO_FIXED_OTP=123456, RATE_LIMIT=off and DATABASE_URL_OWNER set.
# The limit must be off because every test user signs in from one address, faster than 60 calls a minute.
set -u
N="${1:-5}"; API="${API:-http://localhost:4000}"; fail=0
for i in $(seq 1 "$N"); do
  t0=$(date +%s)
  r=$(curl -s -X POST "$API/v1/demo/reset") || { echo "run $i: reset failed"; exit 1; }
  echo "run $i: reset $r"
  for p in phase1 phase2 phase3 phase4 phase5 phase6 phase7 core1 core2 core3 core4; do
    if ! out=$(node "e2e/$p.cjs" 2>&1); then echo "run $i: $p FAILED"; echo "$out" | tail -15; fail=1; break; fi
  done
  [ "$fail" = 1 ] && exit 1
  echo "run $i: all journeys passed in $(( $(date +%s) - t0 ))s"
done
echo "DEMO VERIFIED: $N clean runs in a row"
