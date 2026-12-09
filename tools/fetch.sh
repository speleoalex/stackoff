#!/usr/bin/env bash
# Downloads a pinned third-party file once and checks its SHA-256, so a build never runs
# code that changed upstream. Usage: tools/fetch.sh <url> <sha256> <output file>
set -euo pipefail

url="${1:?usage: $0 <url> <sha256> <output>}" sum="${2:?}" out="${3:?}"
if [ -f "$out" ] && echo "$sum  $out" | sha256sum -c --status; then exit 0; fi
mkdir -p "$(dirname "$out")"
# Maven Central answers 429 to busy CI runners: retry with a growing wait (about 4 minutes in
# all), or as long as its Retry-After header asks.
curl -fsSL --retry 8 --retry-all-errors "$url" -o "$out.part"
if ! echo "$sum  $out.part" | sha256sum -c --status; then
  echo "checksum mismatch for $url: got $(sha256sum "$out.part" | cut -d' ' -f1)" >&2
  rm -f "$out.part"
  exit 1
fi
mv "$out.part" "$out"
