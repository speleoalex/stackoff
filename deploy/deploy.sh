#!/usr/bin/env bash
# Ships what `make release` built to the server and installs it there.
# Usage: STACKOFF_SSH=<ssh host, e.g. an alias from ~/.ssh/config> deploy/deploy.sh
# Nothing is compiled on the server: it only receives dist/, the database scripts, the configs
# and .env (the write password).
set -euo pipefail

host="${STACKOFF_SSH:?set STACKOFF_SSH to the ssh host of the server}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

for file in dist/ts/stackoff-ts dist/php/index.php dist/java/stackoff-java.jar dist/dotnet/stackoff-dotnet \
            dist/cpp/stackoff-cpp dist/python/server.py dist/www/index.html dist/www/snippets.json; do
  [ -f "$file" ] || { echo "missing $file: run make release first" >&2; exit 1; }
done
grep -q '^WRITE_PASSWORD=.' .env 2>/dev/null || { echo "missing WRITE_PASSWORD in .env: see .env.example" >&2; exit 1; }

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/opt/db" "$stage/opt/deploy"
cp -r dist/ts dist/php dist/java dist/dotnet dist/cpp dist/python dist/www "$stage/opt/"
cp db/schema.sql db/seed.sql "$stage/opt/db/"
cp deploy/php-fpm.conf "$stage/opt/deploy/"
cp -r deploy/systemd "$stage/systemd"
cp deploy/Caddyfile deploy/install.sh "$stage/"
install -m 0600 .env "$stage/stackoff.env"

# Upload as the ssh user, then install as root: only the last step needs sudo.
rsync -az --delete "$stage/" "$host:stackoff-release/"
ssh -t "$host" sudo bash stackoff-release/install.sh
