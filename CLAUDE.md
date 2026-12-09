# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What StackOff is

The same tiny "orders" app implemented by six backends (PHP, Java, C#/.NET, C++, TypeScript,
Python) and four frontends (HTML + JS without a build, plain TypeScript, React, Angular). A shell
page lets the visitor pick any frontend and any backend, runs them together in an iframe, and
shows next to it the code of the function that answered, the backend's memory and the request
latency (server time vs network time). Public demo at `https://stackoff.sparkilla.com`, public
repository at `https://github.com/speleoalex/stackoff`.

Read [README.md](README.md) for the public description, commands and deploy, and
`docs_internal/PLAN.md` (git-ignored: it holds the server's address) for decisions, server
budget and the phase list. Keep both up to date when something changes: PLAN.md holds the status
of every phase.

## Working with the owner

- The owner (Alessandro) writes in Italian: answer in Italian. Everything in the repository
  (code, comments, README, PLAN, commit messages) is in **English**, because it is public.
- Global coding rules: read `~/_agents/direttive_codice.md` before writing code. In short:
  English identifiers and comments, minimal code and dependencies, no duplicated logic,
  validated input and parameterized SQL, secure defaults (bind to 127.0.0.1), UIs responsive
  with one URL per view, Italian and English, light and dark theme following the system, no CDN.
- Docs must match the code: every command written in README or PLAN must work as written.
- Do not commit or push unless asked.
- Never put server addresses, users or secrets in this public repository. Server access notes
  live outside it, in `~/_pc/server/oracle_vpn.md`. The write password lives in `.env`
  (git-ignored, 0600); never print it or copy it anywhere else.

## Current status (09/12/2026)

Phases 0 to 4 are done and deployed on 09/12/2026 at https://stackoff.sparkilla.com; phase 5
(optional measurements) is not started.

- Six backends in `backends/<name>/`, each passing the 32 conformance tests directly
  (`make test`) and behind the production Caddy block (tested with a local Caddy 2.11 and
  `php-cgi -b` standing in for PHP-FPM), and through the public site.
- Shell page `frontends/shell/`, frontends `frontends/{js,ts,react,angular}/`, shared code in
  `frontends/common/` (API client and timing report, types, dictionaries, styles). The `js`
  frontend has no build step.
- Write password: `POST /orders` needs
  `Authorization: Bearer $WRITE_PASSWORD`, else 401 `unauthorized`; unset means every write is
  refused. The frontends keep an accepted password in `localStorage`.
- `/info` has a `server` field (the HTTP server).
- Statistics (deployed 09/12/2026): the shell sends request times, frontend
  load (paint, load, asset bytes, JS heap) and backend memory to `/api/ts/measurements`; the
  `#/stats` view shows median and p90 per combination. Latest 100 values per series.
- `deploy/`: Caddy block, systemd units with a shared drop-in, PHP-FPM pool, nightly reset timer,
  `deploy.sh` (local) and `install.sh` (server). CI in `.github/workflows/ci.yml`.

Server side (09/12/2026): everything above is deployed, the password in
`/etc/stackoff/stackoff.env`; all six backends pass 32/32 through the public site. Access, state,
backup and rollback notes are in `docs_internal/SERVER.md` (git-ignored). Redeploying is
`make release && STACKOFF_SSH=<host> deploy/deploy.sh` (it needs `.env`); still ask the owner
first. A public conformance run leaves test orders: `sudo systemctl start stackoff-reset.service`
removes them.

## Commands

The README lists them all (`make help` too). The ones used most while developing:

```bash
make test-<name>   # conformance suite on a throwaway database (refuses if the port is busy)
make test          # every backend
make dev           # dist/www on 127.0.0.1:9100 with /api/<name>/ proxied; start backends with make run-<name>
make check         # tsc (checkJs) over tools, conformance, backends/ts, frontends/{common,js,ts,shell}
make release       # all backends + dist/www: what deploy/deploy.sh ships
```

Toolchains on this machine: Bun 1.4, g++ 13.3, .NET SDK 10.0.115 (AOT links with gcc, no clang
installed), OpenJDK 17 (`--release 17`; the server runs Java 21), PHP 8.2 CLI from XAMPP
(`/opt/lampp`, also has `php-cgi`), Python 3.12 and uv, sqlite3 CLI, Node 24 via nvm for React and Angular (the
system Node is 18: `nvm use 24` before `make www`).

## Architecture rules

- **One contract.** Every backend serves the paths of `contract/openapi.yaml` at its own root;
  in production Caddy maps `/api/<name>/` to it and strips the prefix. A backend is done when
  `make test-<name>` passes. `tools/backend.sh` is the one place that knows how to start each
  backend and its port; the Makefile, the dev server and the tests all go through it.
- **Contract details that are easy to miss:** `Server-Timing: app;dur=<ms>` on *every* response,
  errors as `{"error": ...}` with the codes in the contract, `totalCents` integer money,
  `customer` trimmed, unknown body fields rejected as `validation`, ids validated as positive
  integers (`abc`, `0`, `-1`, `1.5` → 400), `createdBy` = the backend id, `Location` header on 201,
  `GET /info` memory from the cgroup under systemd (`stackoff-<name>.service`) else from
  `/proc/self/status`, split into `anonBytes` (heap, stacks) and `fileBytes` (page cache of
  binaries and database), the write password checked in constant time before the body is parsed.
  The TypeScript backend is the reference implementation of all of this.
- **One database.** All backends open the same SQLite file (`DB_PATH`), set
  `busy_timeout = 5000`, and use the same SQL. Rules shared by every backend go in
  `db/schema.sql`, not in code. The order number is set by a trigger after the insert, so
  re-read the row after inserting. The schema is idempotent and runs in one `BEGIN IMMEDIATE`
  transaction: `tools/init-db.ts` (every `make run-<name>`) and `install.sh` (every deploy)
  apply it to existing databases; the seed only goes into a database with no orders.
- **Measurements are not part of the contract.** Only the TypeScript backend implements
  `POST`/`GET /measurements` (owner's decision, 09/12/2026); open to anyone, every value
  validated, capped at 100 per series by a trigger. Its tests live in `backends/ts/test/`, which
  `tools/backend.sh test` runs only on the throwaway database: never point them at the public
  site, and do not add them to `conformance/` (that suite also runs against production).
- **Ports:** ts 9101, php 9102 (`php -S` locally, PHP-FPM FastCGI in production), java 9103,
  dotnet 9104, cpp 9105, python 9106. Env vars: `HOST` (default 127.0.0.1), `PORT`, `DB_PATH`,
  `WRITE_PASSWORD` (`tools/backend.sh run` reads `.env`, `test` sets a random one).
- **Minimal frameworks:** no framework for PHP, Java (JDK `HttpServer` + sqlite-jdbc), C++
  (cpp-httplib + SQLite amalgamation, static binary) and Bun; minimal API with Native AOT for
  .NET; FastAPI + Pydantic for Python (the owner asked for them), shipped as `server.py` plus
  packages installed by `make build-python` for the server's platform. The visible code should show the language, not a framework.
- **Visible code.** Wrap each function worth showing in `@snippet <name>` / `@end` comments, using
  the same names in every stack (`list-orders`, `get-order`, `create-order`, `customer-stats`,
  `memory`, `server-timing`); the frontends mark the code that calls each endpoint with the
  same names. `make snippets` fails on unclosed or duplicate markers.
- **Frontends and shell.** The frontends know nothing about the shell except
  `frontends/common/api.js`, which posts a timing report to the parent window after each call.
- **common/ is JavaScript with JSDoc types**, not TypeScript: the `js` frontend imports it in the
  browser with no build (`make fe-js` copies it to `dist/www/fe/common/`, so `../common/` works
  the same in the repo and on the server). Type it with JSDoc; React and Angular compile it with
  `allowJs` and the root tsconfig checks it with `checkJs`. Imports inside common/ need the `.js`
  extension. Its files have no hash in their names: Caddy serves them with `no-cache`.
  The shell follows the iframe's hash and mirrors it with `replaceState`, and moves the iframe
  with `location.replace`, so history has one entry per step. Each frontend routes on the hash
  with plain links, no router library (a router using `pushState` would not fire `hashchange`).
- **Headers.** `deploy/Caddyfile` holds the Content-Security-Policy (no inline scripts or styles,
  no other hosts) and COOP/COEP (cross-origin isolation, needed for the JS memory measurement);
  `tools/dev-server.ts` reads the whole header block from there, so violations show up locally.
- **Build locally, ship artifacts.** Nothing is compiled on the server. `dist/` holds what gets
  deployed. No Docker anywhere on the server.

## Target server (constraints, no addresses here)

Oracle Always Free VM, x86_64, Ubuntu 24.04, 952 MB RAM with ~590 MB available, 2 GB swap,
1/8 OCPU burstable. It is the owner's **WireGuard VPN server** and already runs Caddy as reverse
proxy with automatic certificates. Consequences:

- total budget for StackOff ~150-200 MB of anonymous memory (~89 MB used on 09/12/2026; file
  pages come on top but the kernel reclaims them); each backend is a systemd unit with `MemoryMax=` and
  sandboxing (`ProtectSystem=strict`, `ReadWritePaths=` only the database directory,
  `IPAddressAllow=localhost` only: the server routes the VPN, so a backend must not reach it);
  all units run in `stackoff.slice`, `CPUQuota=100%` of the two vCPUs;
- never touch the WireGuard configuration or the existing Caddy sites; add a separate
  `stackoff.sparkilla.com` block and reload Caddy;
- the VM's public IP is ephemeral: if the VM is recreated, the DNS record must follow;
- deploying, installing packages or reloading services there are outward-facing actions: ask the
  owner first.

## Gotchas found so far

- Do not stop test servers with `pkill -f <pattern>` or `pgrep -f`: the pattern also matches the
  shell running the command, which then kills itself (exit 144). Keep the PID (`$!`) and `kill`
  it, or use `pgrep -x <exact name>`.
- `bun build --compile` embeds the whole Bun runtime: the binary is ~80 MB on disk even though
  the process uses ~30 MB of RAM.
- SQLite `lower()` folds ASCII only: the customer filter is case-insensitive for ASCII letters in
  every backend, consistently, because they all use the same SQL.
- The conformance suite writes orders into the database it tests; `make test-<name>` always uses
  a throwaway copy, and refuses to start if something already answers on the port (it would
  otherwise test that process, on the real database).
- `php -S` with `PHP_CLI_SERVER_WORKERS` forks workers that keep the port after the parent is
  killed: `tools/backend.sh` stops them with `pkill -P <parent pid>`.
- The local PHP loads `/opt/lampp/etc/php.ini` with `serialize_precision = 100`; the PHP
  backend sets it to -1 itself.
- cpp-httplib turns on `SO_REUSEPORT` by default, so stale instances shared the port silently;
  the C++ backend uses `SO_REUSEADDR` only.
- `dotnet publish -o dist/dotnet` fails with MSB1008 on SDK 10.0.115 (any path ending in
  `/dotnet`); the Makefile uses `dist/dotnet/`.
- Angular: a `<base href>` makes `href="#/x"` resolve against the base, dropping `?backend=` and
  reloading the page on the wrong backend. There is no `<base>` tag. Critical CSS inlining is
  off because it adds an inline script the CSP forbids.
- PHP-FPM under systemd cannot open `/proc/self/fd/2` (stderr is a journald socket): its
  `error_log` is `syslog`.
- On the server run `caddy validate` as the `caddy` user: as root it creates root-owned log files
  and the next reload fails. `install.sh` does so.
- A cgroup is charged for a file page by whoever reads it first (rsync, apt), so right after a
  deploy the backends looked tiny (Bun 5 MB). `install.sh` drops the page cache between stop and
  start. With its binary pages counted, Bun's unit uses ~60 MB: its `MemoryMax=` is 128M.
- The first public conformance run of ts once had 3 failures right after a deploy, and three
  reruns passed; most likely bun test's 5 s timeout on a cold start. Not proven.
- `bun build` on an HTML file cannot leave an absolute `href` unresolved: the shell and the TS
  frontend link the favicon relatively, Angular uses the unhashed `/favicon.svg` copied by
  `make shell`.
- pip 24 `--platform` could not resolve the pydantic-core wheels: `make build-python` uses
  `uv pip install --target ... --python-platform x86_64-manylinux_2_28 --require-hashes`.
- Caddy's FastCGI transport passes `Authorization` to PHP as `HTTP_AUTHORIZATION` (verified
  locally); Starlette decodes headers as latin-1, so the Python backend encodes back to compare.
- ASP.NET watches its content root for configuration changes, and the content root defaults to
  the working directory: started from a home directory, the .NET backend hung at 300 MB. It
  uses the binary's folder instead.
- Backends started at the same moment each applied the schema at once and one failed with "no
  such table": the schema is now one `BEGIN IMMEDIATE` transaction, and `init-db.ts` sets a
  busy timeout first.
- `kill` on the pid of `tools/backend.sh run php` leaves the `php -S` workers on port 9102 (the
  script `exec`s php, whose workers are its children): kill the pids `ss -ltnp` shows on 9102.
- A transient unit named `stackoff-*` (handy to test the sandbox: `systemd-run --unit=stackoff-x`)
  inherits the drop-in, `Restart=on-failure` included, which wins over `-p Restart=no`: a failing
  test command restarts forever. Wrap it so it exits 0 (`sh -c 'curl ...; echo $?'`). The
  network filter drops packets silently, so a blocked curl ends in a timeout (exit 28).
