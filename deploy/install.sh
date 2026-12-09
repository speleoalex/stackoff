#!/usr/bin/env bash
# Runs on the server as root, called by deploy/deploy.sh. Idempotent: the first run creates the
# user and the database, later runs replace the files and restart the backends.
# It never edits the main Caddyfile: that needs `import stackoff.caddy` once, added by hand.
set -euo pipefail

release="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
backends=(ts php java dotnet cpp python)
units=("${backends[@]/#/stackoff-}")
units=("${units[@]/%/.service}")

for command in java php-fpm8.3 python3 sqlite3 caddy; do
  command -v "$command" >/dev/null || { echo "missing $command: see the Deploy section of README.md" >&2; exit 1; }
done

id -u stackoff >/dev/null 2>&1 || useradd --system --home-dir /var/lib/stackoff --shell /usr/sbin/nologin stackoff
install -d -o stackoff -g stackoff -m 0750 /var/lib/stackoff
rsync -a --delete --chown=root:root --chmod=D755,F644 "$release/opt/" /opt/stackoff/
chmod 755 /opt/stackoff/ts/stackoff-ts /opt/stackoff/dotnet/stackoff-dotnet /opt/stackoff/cpp/stackoff-cpp
rsync -a --chown=root:root --chmod=D755,F644 "$release/systemd/" /etc/systemd/system/
install -m 0644 "$release/Caddyfile" /etc/caddy/stackoff.caddy
# The write password: readable by root only (systemd reads it before dropping privileges).
install -D -m 0600 -o root -g root "$release/stackoff.env" /etc/stackoff/stackoff.env
rm -f "$release/stackoff.env"

# The schema is idempotent: applied on every deploy, it adds what a new release needs.
seed=(); [ -f /var/lib/stackoff/stackoff.db ] || seed=(".read /opt/stackoff/db/seed.sql")
runuser -u stackoff -- sqlite3 /var/lib/stackoff/stackoff.db ".timeout 5000" ".read /opt/stackoff/db/schema.sql" "${seed[@]}"

systemctl daemon-reload
systemctl enable --quiet "${units[@]}" stackoff-reset.timer
systemctl stop "${units[@]}"
# A cgroup is charged for a file page by whoever reads it first: here rsync and apt, not the
# backend. Dropping the clean page cache lets each backend's memory include its own binary and
# runtime again. Harmless: the cache refills from disk.
sync
echo 1 > /proc/sys/vm/drop_caches
systemctl start "${units[@]}"
systemctl start stackoff-reset.timer

if grep -q '^[[:space:]]*import stackoff.caddy' /etc/caddy/Caddyfile; then
  # As the caddy user: run as root, validate creates root-owned log files and the reload then fails.
  runuser -u caddy -- caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  systemctl reload caddy
else
  echo "Caddy not reloaded: add 'import stackoff.caddy' to /etc/caddy/Caddyfile, then systemctl reload caddy" >&2
fi

# On 1/8 of a CPU, Java and Python take several seconds to start.
for port in 9101 9103 9104 9105 9106; do
  for _ in $(seq 1 30); do
    curl -fs -o /dev/null "http://127.0.0.1:$port/health" && continue 2
    sleep 1
  done
  echo "no answer on port $port" >&2
done
systemctl --no-pager --lines=0 status "${units[@]}" | grep -E '●|Memory:'
free -m
