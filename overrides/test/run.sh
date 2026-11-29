#!/bin/sh
# Runs the override test, the playback, rate, SyncPlay, live and hidden controls, pressed, focus and share tests: Litefin's built page with the overrides, the mock
# Jellyfin server and a headless WebKit. Needs Node 22, python3, Litefin's dist (sh ../../fetch.sh makes it) and
# playwright-core with its WebKit build:
#
#   mkdir -p /tmp/pw && cd /tmp/pw && npm install playwright-core@1.63.0 && npx playwright-core install webkit
#   PLAYWRIGHT_DIR=/tmp/pw sh run.sh [dist dir]
#
# On Linux, `install --with-deps webkit` also gets the libraries WebKit needs.
#
# The override test runs as three shards and the playback, rate, SyncPlay, live and hidden tests beside them, each its
# own process with its own servers. Each prints to a log of its own, shown when it finishes, and the
# script fails if any of them did. All browser tests start at once by default. OVERRIDE_LANES=N runs them in N lanes
# instead, so at most N processes run at a time, the long ones spread over the lanes; use it on
# a runner with few cores. OVERRIDE_SHARDS=1 runs the override test as one process, then
# the playback test, and prints straight to the terminal.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
: "${PLAYWRIGHT_DIR:?set PLAYWRIGHT_DIR to the folder holding node_modules/playwright-core}"

# The built page has to match the patches in this tree, or the tests fail on behavior the page doesn't have.
# A dist dir given as an argument is the caller's own and isn't checked.
[ $# -gt 0 ] || sh "$here/../../fetch.sh" --check

node --test "$here/assessment-unit.test.mjs"

if [ "${OVERRIDE_SHARDS:-3}" = 1 ]; then
    node "$here/overrides.test.mjs" "$@"
    node "$here/playback.test.mjs" "$@"
    node "$here/rate.test.mjs" "$@"
    node "$here/syncplay.test.mjs" "$@"
    node "$here/live.test.mjs" "$@"
    node "$here/hidden.test.mjs" "$@"
    node "$here/pressed.test.mjs" "$@"
    node "$here/focus.test.mjs" "$@"
    node "$here/recovery.test.mjs" "$@"
    node "$here/share.test.mjs" "$@"
    exit 0
fi

# One test process, by name, with its output in its own log.
run_job() {
    name=$1
    shift
    case "$name" in
        overrides-[012]) SHARDS=3 SHARD=${name#overrides-} node "$here/overrides.test.mjs" "$@" >"$logs/$name.log" 2>&1 ;;
        *) node "$here/$name.test.mjs" "$@" >"$logs/$name.log" 2>&1 ;;
    esac
}

# The names it is given, one after another. Every one runs, the last failure is the result.
run_lane() {
    lane_status=0
    for name in $lane_names; do
        run_job "$name" "$@" || lane_status=1
    done
    exit $lane_status
}

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
lanes=${OVERRIDE_LANES:-all}
pids=

if [ "$lanes" = all ]; then
    for name in overrides-0 overrides-1 overrides-2 playback rate syncplay live hidden pressed focus recovery share; do
        run_job "$name" "$@" &
        pids="$pids $!"
    done
else
    case "$lanes" in
        '' | *[!0-9]* | 0) echo "OVERRIDE_LANES must be all or a number of at least 1" >&2; exit 2 ;;
    esac
    # Longest first, each into the lane with the least time so far. The numbers are seconds
    # each process takes on its own, so two lanes come out about even.
    n=0
    while [ "$n" -lt "$lanes" ]; do
        eval "names_$n="
        n=$((n + 1))
    done
    plan=$(printf '%s\n' 253 overrides-0 164 overrides-1 180 playback 106 overrides-2 82 live 59 syncplay 27 hidden 20 pressed 17 rate 25 focus 40 recovery 60 share |
        paste - - | awk -v lanes="$lanes" '
            { best = 0; for (i = 1; i < lanes; i++) if (load[i] < load[best]) best = i
              load[best] += $1; print best, $2 }')
    while read -r lane name; do
        eval "names_$lane=\"\$names_$lane $name\""
    done <<EOF2
$plan
EOF2
    n=0
    while [ "$n" -lt "$lanes" ]; do
        eval "lane_names=\$names_$n"
        (run_lane "$@") &
        pids="$pids $!"
        n=$((n + 1))
    done
fi

status=0
for pid in $pids; do
    wait "$pid" || status=1
done
for log in "$logs"/*.log; do
    echo "== $(basename "$log" .log)"
    cat "$log"
done
exit $status
