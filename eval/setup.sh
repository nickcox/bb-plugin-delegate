#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
mkdir .local
cd .local
mkdir tmp home
export TMPDIR="$PWD/tmp" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
rev=d8cc7844b3bafccf6166c2daf1be4313de76406e
git init -q ce
git -C ce fetch --depth=1 https://github.com/UiPath/coder_eval.git "$rev"
git -C ce checkout -q --detach "$rev"
test "$(git -C ce rev-parse HEAD)" = "$rev"
env -i HOME="$PWD/home" TMPDIR="$TMPDIR" PATH=/opt/homebrew/bin:/usr/bin:/bin UV_CACHE_DIR="$PWD/cache" UV_PYTHON_INSTALL_DIR="$PWD/python" UV_PYTHON_BIN_DIR="$PWD/home/bin" UV_LINK_MODE=copy uv --no-config sync --directory ce --frozen --no-dev --extra pi --no-editable --managed-python --python 3.14.5
