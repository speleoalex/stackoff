#!/usr/bin/env bash
# Builds dist/java/stackoff-java.jar and its libraries in dist/java/lib/ (works from any directory).
# Compiles with --release 17: the local JDK is 17, the server runs Java 21.
# Run: java -Xmx48m -XX:+UseSerialGC -jar dist/java/stackoff-java.jar
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
vendor="$here/vendor"
out="$root/dist/java"
maven="https://repo1.maven.org/maven2"

# Pinned jars. sqlite-jdbc declares slf4j as optional and logs through java.util.logging
# when it is missing, so slf4j is not shipped. Gson needs nothing at run time.
sqlite_jar="sqlite-jdbc-3.55.0.0.jar"
gson_jar="gson-2.15.0.jar"
"$root/tools/fetch.sh" "$maven/org/xerial/sqlite-jdbc/3.55.0.0/$sqlite_jar" \
  e3c658125a6faf6399baa84bb4418c739f4eab8266be9648c0c1a0df97ec2c0f "$vendor/$sqlite_jar"
"$root/tools/fetch.sh" "$maven/com/google/code/gson/gson/2.15.0/$gson_jar" \
  96d3dd843dc2911de01cdabcd50064cb9e860353102a0a78c96fd833d396fc7d "$vendor/$gson_jar"

# Always a clean build: no stale classes or old jar versions can survive in dist/.
# -classfile: Gson's classes carry Error Prone annotations, needed only to compile Gson itself.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
javac --release 17 -Xlint:all,-classfile -Werror -encoding UTF-8 -d "$work/classes" \
  -cp "$vendor/$gson_jar" "$here/src/StackOff.java"
printf 'Class-Path: lib/%s lib/%s\n' "$sqlite_jar" "$gson_jar" >"$work/manifest.txt"
rm -rf "$out"
mkdir -p "$out/lib"
cp "$vendor/$sqlite_jar" "$vendor/$gson_jar" "$out/lib/"
jar --create --file "$out/stackoff-java.jar" --main-class StackOff --manifest "$work/manifest.txt" \
  -C "$work/classes" .
echo "built $out/stackoff-java.jar"
