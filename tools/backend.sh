#!/usr/bin/env bash
# The one place that knows how to start each backend.
#   tools/backend.sh run  <name>   start it in the foreground on its port (data/stackoff.db),
#                                  with the variables of .env that are not already set
#   tools/backend.sh test <name>   start it on a throwaway copy of the database with a random
#                                  write password, run the conformance suite (and the backend's
#                                  own tests in backends/<name>/test/) against it, stop it
#   tools/backend.sh port <name>   print its local port (used by tools/dev-server.ts)
# Backends with a build (java, dotnet, cpp, python) run from dist/: make build-<name> first.
set -euo pipefail

usage="usage: $0 run|test|port ts|php|java|dotnet|cpp|python"
action="${1:?$usage}"
name="${2:?$usage}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

case "$name" in
  ts)     default_port=9101 ;;
  php)    default_port=9102 ;; # local only: in production PHP-FPM listens on a socket
  java)   default_port=9103 ;;
  dotnet) default_port=9104 ;;
  cpp)    default_port=9105 ;;
  python) default_port=9106 ;;
  *)      echo "$usage" >&2; exit 2 ;;
esac
export HOST="${HOST:-127.0.0.1}" PORT="${PORT:-$default_port}" DB_PATH="${DB_PATH:-$root/data/stackoff.db}"

start() {
  case "$name" in
    ts)     exec bun "$root/backends/ts/src/server.ts" ;;
    php)    PHP_CLI_SERVER_WORKERS=4 exec php -S "$HOST:$PORT" "$root/backends/php/index.php" ;;
    # Small heap, committed lazily, only the light JIT compiler: ~60 MB RSS instead of ~90.
    java)   exec java -Xms8m -Xmx48m -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:-UsePerfData \
              -jar "$root/dist/java/stackoff-java.jar" ;;
    dotnet) exec "$root/dist/dotnet/stackoff-dotnet" ;;
    cpp)    exec "$root/dist/cpp/stackoff-cpp" ;;
    python) PYTHONPATH="$root/dist/python/lib" exec python3 "$root/dist/python/server.py" ;;
  esac
}

case "$action" in
  port) echo "$PORT" ;;
  run)
    # KEY=value lines, read as data (not sourced): a password may contain $ or quotes.
    if [ -f "$root/.env" ]; then
      while IFS="=" read -r key value || [ -n "$key" ]; do
        case "$key" in ''|\#*) continue ;; esac
        [ -n "${!key+set}" ] || export "$key=$value"
      done <"$root/.env"
    fi
    bun "$root/tools/init-db.ts" "$DB_PATH" >/dev/null # creates it, or adds what the schema gained
    start
    ;;
  test)
    if curl -fs "http://$HOST:$PORT/health" >/dev/null 2>&1; then
      echo "port $PORT is already in use: stop the running $name backend first" >&2
      exit 1
    fi
    work="$(mktemp -d)"
    # pkill -P (by parent pid) also stops the php -S workers, which keep the port otherwise.
    trap 'pkill -P "${server_pid:-0}" 2>/dev/null || true; kill "${server_pid:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
    export DB_PATH="$work/stackoff.db"
    WRITE_PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
    export WRITE_PASSWORD
    bun "$root/tools/init-db.ts" "$DB_PATH" >/dev/null
    start >"$work/server.log" 2>&1 &
    server_pid=$!
    for _ in $(seq 1 100); do
      curl -fs "http://$HOST:$PORT/health" >/dev/null && break
      sleep 0.1
    done
    cd "$root"
    # The contract suite, plus the backend's own tests if it has any (backends/<name>/test/).
    tests=(conformance/)
    [ -d "backends/$name/test" ] && tests+=("backends/$name/test/")
    BASE_URL="http://$HOST:$PORT" bun test "${tests[@]}" || { echo "--- $name server log"; cat "$work/server.log"; exit 1; }
    ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
