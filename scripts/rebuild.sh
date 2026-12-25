#!/bin/sh
# Rebuilds every number from the saved data. The parts don't depend on each other, so they run together.
set -e
cd "$(dirname "$0")/.."
export OMP_NUM_THREADS=2
PY="${PY:-.venv/bin/python}"
mkdir -p results
rm -f data/table.pkl  # made again from the raw files
"$PY" -c "from salt.forecast import cached; cached()"
pids=""
for part in model storms replay; do "$PY" -m salt.export $part & pids="$pids $!"; done
for mode in forecast known unknown; do "$PY" -m salt.forecast $mode > results/$mode.json & pids="$pids $!"; done
"$PY" -m salt.study > results/storms.json & pids="$pids $!"  # pounds of chloride, not salt
for p in $pids; do wait "$p"; done
echo "Done."
