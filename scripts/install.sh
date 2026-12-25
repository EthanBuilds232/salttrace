#!/bin/sh
# Sets up Python for rebuilding the model. The website itself needs nothing installed.
set -e
cd "$(dirname "$0")/.."
python3 -m venv .venv
.venv/bin/python -m pip install -q -r requirements.txt
echo "Ready. Next: scripts/rebuild.sh"
