#!/bin/bash
# fd 3 is a private duplex pipe for this Bash tool call, independent of stdout.
set -eu
/usr/bin/jq -cn --args '$ARGS.positional' -- "$$" "$(pwd -P)" "${0##*/}" "$@" >&3
IFS=' ' read -r -u 3 id status json
test "$id" = "$$"
printf '%s\n' "$json" | /usr/bin/jq -jr .
exit "$status"
