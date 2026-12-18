set -eu
umask 077
cd "$(dirname "$0")"
exec /usr/bin/env -i ACCOUNT="$HOME" PATH=/bin:/usr/bin:/opt/homebrew/bin /opt/homebrew/bin/node run.ts "$@"
