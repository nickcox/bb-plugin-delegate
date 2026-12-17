#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
local_dir="$PWD/.local"
exec env -i PATH=/opt/homebrew/bin:/usr/bin:/bin HOME="$local_dir/home" ACCOUNT="$HOME" LOCAL="$local_dir" \
  TMPDIR="$local_dir/tmp" TELEMETRY_ENABLED=false DO_NOT_TRACK=1 PI_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 \
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL='' \
  "$local_dir/ce/.venv/bin/python" run.py "$@" </dev/null
