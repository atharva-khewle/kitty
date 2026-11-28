#!/usr/bin/env bash
# Run every test suite, one after another, and print a summary table. Full logs: .cache/check-all/<suite>.log
#   scripts/check-all.sh                 # program (cargo test in Docker), agent, mobile, web, and e2e when the stack is up
#   scripts/check-all.sh --quick         # agent + mobile + web only (no Docker, no e2e)
#   scripts/check-all.sh --no-e2e        # everything except the end-to-end run on the local chain
#   scripts/check-all.sh --no-program    # everything except the program tests (Docker)
#   KITTY_DOCKER_CPUS=4 KITTY_DOCKER_MEM=6g scripts/check-all.sh   # Docker caps for the program tests
#
# Suites never run in parallel, to keep the PC responsive. e2e needs the validator (127.0.0.1:8899) and the app
# (http://localhost:3000) running; otherwise it is SKIPped with the reason. SKIP is not a failure.
# Exit 1 if any suite failed.
set -euo pipefail
cd "$(dirname "$0")/.."

QUICK=0; NO_E2E=0; NO_PROGRAM=0
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1 ;;
    --no-e2e) NO_E2E=1 ;;
    --no-program) NO_PROGRAM=1 ;;
    -h|--help) awk 'NR>1 && /^set /{exit} NR>1{sub(/^# ?/,""); print}' "$0"; exit 0 ;;
    *) echo "usage: $0 [--quick] [--no-e2e] [--no-program]" >&2; exit 2 ;;
  esac
done

LOG_DIR=".cache/check-all"
mkdir -p "$LOG_DIR"
FAILED=0
RESULTS=()   # one line per suite: name|PASS or FAIL or SKIP|seconds|note

fmt_time() { printf '%dm%02ds' $(( $1 / 60 )) $(( $1 % 60 )); }

run_suite() { # <name> <shell command>
  local name="$1" cmd="$2" log="$LOG_DIR/$1.log" t0 t1 secs rc=0
  echo ""
  echo "== $name: $cmd"
  t0=$(date +%s)
  bash -c "$cmd" > "$log" 2>&1 || rc=$?
  t1=$(date +%s)
  secs=$(( t1 - t0 ))
  if [ "$rc" = 0 ]; then
    echo "   PASS ($(fmt_time "$secs"))"
    RESULTS+=("$name|PASS|$secs|")
  else
    FAILED=1
    echo "   FAIL ($(fmt_time "$secs"), exit $rc). Last 40 lines of $log:"
    tail -n 40 "$log" | sed 's/^/   | /'
    RESULTS+=("$name|FAIL|$secs|log: $log")
  fi
}

skip_suite() { # <name> <reason>
  echo ""
  echo "== $1: SKIP ($2)"
  RESULTS+=("$1|SKIP||$2")
}

validator_up() {
  local resp
  resp="$(curl -s --max-time 3 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8899 || true)"
  grep -q '"ok"' <<< "$resp"
}
app_up() { curl -fsS --max-time 5 http://localhost:3000/api/config >/dev/null 2>&1; }

PROGRAM_CMD='KITTY_DOCKER_CPUS=${KITTY_DOCKER_CPUS:-4} KITTY_DOCKER_MEM=${KITTY_DOCKER_MEM:-6g} bash docker/run.sh "cargo test -p kitty -- --test-threads=4"'
AGENT_CMD='cd agent && npm test'
MOBILE_CMD='cd mobile && npx tsc --noEmit && npm test'
WEB_CMD='cd web && npx tsc --noEmit -p . && npm run lint'
E2E_CMD='cd web && npm run e2e:local'

if [ "$QUICK" = 1 ]; then skip_suite program "--quick"
elif [ "$NO_PROGRAM" = 1 ]; then skip_suite program "--no-program"
else run_suite program "$PROGRAM_CMD"; fi

run_suite agent "$AGENT_CMD"
run_suite mobile "$MOBILE_CMD"
run_suite web "$WEB_CMD"

if [ "$QUICK" = 1 ]; then skip_suite e2e "--quick"
elif [ "$NO_E2E" = 1 ]; then skip_suite e2e "--no-e2e"
elif ! validator_up; then skip_suite e2e "validator on 127.0.0.1:8899 is not responding (scripts/dev-up.sh)"
elif ! app_up; then skip_suite e2e "app on http://localhost:3000 is not responding (cd web && npm run dev)"
else run_suite e2e "$E2E_CMD"; fi

echo ""
echo "== Summary"
printf '  %-10s %-6s %-9s %s\n' "suite" "result" "time" "note"
for r in "${RESULTS[@]}"; do
  IFS='|' read -r name st secs note <<< "$r"
  t="-"
  if [ -n "$secs" ]; then t="$(fmt_time "$secs")"; fi
  printf '  %-10s %-6s %-9s %s\n' "$name" "$st" "$t" "$note"
done

if [ "$FAILED" = 1 ]; then
  echo "  One or more suites FAILED."
  exit 1
fi
echo "  All suites passed (SKIP is not a failure)."
