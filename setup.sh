#!/usr/bin/env bash
# Install the pKa search site: Python packages, Ketcher, and the SQLite database.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required." >&2
  exit 1
fi

python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r requirements.txt

if [[ ! -f static/ketcher/index.html ]]; then
  tmp="$(mktemp -d)"
  echo "Downloading Ketcher 3.18.0…"
  curl -L --fail -o "$tmp/ketcher.zip" \
    "https://github.com/epam/ketcher/releases/download/v3.18.0/ketcher-standalone-3.18.0.zip"
  mkdir -p static/ketcher
  unzip -q "$tmp/ketcher.zip" -d static/ketcher \
    -x "popup.html" "duo.html" "closable.html" "iframe.html" \
       "static/js/popup*" "static/js/duo*" "static/js/closable*" \
       "static/css/popup*" "static/css/duo*" "static/css/closable*"
  rm -rf "$tmp"
fi

.venv/bin/python build_db.py
echo
echo "Installed. Start the site with ./start.sh"
echo "Then open http://127.0.0.1:8000/"
