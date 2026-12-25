#!/bin/sh
# Rebuilds every number from the saved data. The parts don't depend on each other, so a few run at once.
set -e
cd "$(dirname "$0")/.."
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-2}" PY="${PY:-.venv/bin/python}"
mkdir -p results
rm -f data/table.pkl  # made again from the raw files
"$PY" -c "from salt.forecast import cached; cached()"
"$PY" -m salt.forecast forecast > results/forecast.json  # early.json needs its warning count
tr '\n' '\0' <<'PARTS' | xargs -0 -P "${JOBS:-3}" -I% sh -c %
"$PY" -m salt.export model
"$PY" -m salt.export replay
"$PY" -m salt.strips > results/strips.json
"$PY" -m salt.strips timing > results/timing.json
"$PY" -m salt.forecast early > results/early.json
"$PY" -m salt.forecast known > results/known.json
"$PY" -m salt.forecast unknown > results/unknown.json
"$PY" -m salt.export storms
"$PY" -m salt.study > results/storms.json
PARTS
echo "Done."
