# StackOff

**One app. Six backends. Four frontends. Real code, real RAM, real latency.**

StackOff is the same tiny orders app written in PHP, Java, C#/.NET, C++, TypeScript and Python
on the server side, and in plain HTML and JavaScript, plain TypeScript, React and Angular in the
browser. A web page lets you pick any frontend and any backend, runs them together in an iframe,
and shows next to it:

- the code that just answered: the frontend function that made the request and the backend
  function that served it, in their languages;
- how much memory the backend is using right now, and which runtime, framework and HTTP server
  it runs on;
- how long each request took, split into server time and network time.

A second view puts one function side by side in every language, and a third collects these
measurements from every visitor and compares all the combinations.

All backends implement one contract ([contract/openapi.yaml](contract/openapi.yaml)), pass one
test suite ([conformance/](conformance/)) and share one SQLite database: an order created through
PHP is listed by the C++ backend a moment later.

Live demo: <https://stackoff.sparkilla.com>

> Status: deployed. Every backend passes the conformance suite locally and through the public
> site.

## The stacks

| Backend | How it runs | Shipped as | Idle RAM, process RSS measured locally |
|---|---|---|---:|
| TypeScript | Bun, `Bun.serve` + `bun:sqlite` | one binary, 82 MB (the Bun runtime is inside) | ~30 MB |
| PHP 8.3 | PHP-FPM behind Caddy, PDO SQLite, no framework | one PHP file | ~16 MB per worker, none at rest |
| Java 21 | JDK `HttpServer` + sqlite-jdbc + Gson | 14 KB jar + 13 MB of libraries | ~60 MB |
| C#/.NET 10 | ASP.NET Core minimal API, Native AOT | 11 MB binary + SQLite library | ~27 MB |
| C++20 | cpp-httplib + SQLite + nlohmann/json | 3.9 MB static binary | ~9 MB |
| Python 3.12 | FastAPI + Pydantic on Uvicorn, `sqlite3` from the standard library | one Python file + 17 MB of packages | ~50 MB |

| Frontend | How it is built | Bundle |
|---|---|---:|
| HTML + JS, no framework | no build: `<template>` markup, ES modules loaded as they are | 22 KB, not minified |
| TypeScript, no framework | DOM built by hand, bundled by Bun | 8 KB |
| React 19 | hooks and context, Vite | 229 KB |
| Angular 22 | standalone components, signals, `httpResource`, zoneless | 166 KB |

Frameworks are kept to a minimum on purpose: the code on screen should show the language, not
a framework. The numbers depend on these choices, and the page says so. The four frontends
share their data types, dictionaries and styles ([frontends/common/](frontends/common/)), so
what differs between them is what the frameworks bring. The shared modules are plain
JavaScript with JSDoc types: the HTML + JS frontend loads them in the browser as they are, and
the TypeScript, React and Angular builds type-check them like their own code. None of them uses a router library:
each view is a hash URL (`#/orders`, `#/orders/3`, `#/new`, `#/stats`).

## Try it locally

Requirements: Linux x86_64 (on Windows, WSL2), `make`, `curl`, [Bun](https://bun.sh) 1.2 or
newer. Each backend adds its own toolchain, needed only to build or run that backend:

| Backend | Needs |
|---|---|
| ts | nothing more |
| php | PHP 8.2 or newer with `pdo_sqlite` |
| java | JDK 17 or newer (`javac`, `jar`); the build downloads sqlite-jdbc and Gson from Maven Central |
| dotnet | .NET SDK 10 with gcc (Native AOT links with it); packages come from NuGet |
| cpp | g++ 13 or newer; the build downloads cpp-httplib, nlohmann/json and SQLite |
| python | `python3` 3.12 to run it, [uv](https://docs.astral.sh/uv/) to build it: it installs the hash-pinned packages from PyPI |
| React, Angular frontends | Node 24 (`nvm use 24`); `npm ci` installs the pinned packages |

Every download is pinned by SHA-256 in [tools/fetch.sh](tools/fetch.sh) calls.

```bash
make db             # data/stackoff.db: schema, plus five seed orders when it has none
make run-ts         # one backend on its local port (also run-php, run-java, run-dotnet, run-cpp, run-python)
make test-ts        # conformance suite (plus backends/<name>/test/, if any) on a throwaway database
make test           # the same for all six
make www            # shell page, frontends and code snippets into dist/www/
make dev            # build dist/www and serve it on http://127.0.0.1:9100
make check          # type-check everything outside the React and Angular apps (JS included)
make release        # everything the deploy ships: make build (all backends) + make www
```

`make dev` serves the page the way production does: the site from `dist/www/`, and
`/api/<backend>/` forwarded to the backend's local port with the prefix removed. Start the
backends you want to try with `make run-<backend>` in other terminals; the page says so when one
does not answer.

| Backend | Local port |
|---|---:|
| ts | 9101 |
| php | 9102 |
| java | 9103 |
| dotnet | 9104 |
| cpp | 9105 |
| python | 9106 |

Any running backend can be checked against the contract with
`BASE_URL=http://127.0.0.1:<port> WRITE_PASSWORD=<its password> bun test conformance/`.

### The write password

Reading is open, creating an order is not: `POST /orders` needs
`Authorization: Bearer <password>`, the value of `WRITE_PASSWORD` in the backend's environment,
and answers 401 otherwise. It keeps bots and strangers from filling the public demo. With no
password set, every write is refused. Each backend compares it in constant time with what its
language offers (`timingSafeEqual`, `hash_equals`, `MessageDigest.isEqual`,
`CryptographicOperations.FixedTimeEquals`, `hmac.compare_digest`, a plain loop in C++).

`make run-<backend>` reads it from `.env` (git-ignored; copy [.env.example](.env.example)), and
`make test-<backend>` gives each run a random one. The frontends have a password field in the
new order form: a password the backend accepts stays in the browser's `localStorage` and fills
the field next time, for every frontend and backend; one it refuses is forgotten.

## The page

| URL | Shows |
|---|---|
| `#/<frontend>/<backend>/<view>` | the demo, e.g. `#/react/cpp/orders/3`: React talking to C++, on order 3 |
| `#/compare/<function>` | one function in every language: `list-orders`, `get-order`, `create-order`, `customer-stats`, `memory`, `server-timing` |
| `#/stats` | speed and memory of every combination, from every visitor's browser |

The address bar follows the app inside the iframe, so back and forward work and any state can
be shared as a link. Italian and English, light and dark theme following the system. The page
loads nothing from other hosts, and the Content-Security-Policy forbids it. It is also
cross-origin isolated (`Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`), which
lets it measure the JavaScript memory of the frontend.

## How the code gets on screen

Each function worth showing is wrapped in two comments, with the same names in every stack:

```ts
// @snippet list-orders
function listOrders(url: URL): Response { ... }
// @end
```

[tools/extract-snippets.ts](tools/extract-snippets.ts) collects them from `backends/` and
`frontends/` into `dist/www/snippets.json`, keyed by name and stack, with file and line numbers,
and highlights them with highlight.js at build time. No code is copied by hand, so what you see
is what runs.

## How memory and latency are measured

- **Memory.** On the server every backend is a `stackoff-<name>.service` systemd unit and reports
  the `memory.current` and `memory.peak` of its own cgroup: all its processes, which is the only
  fair number for PHP-FPM. Elsewhere it falls back to the process resident set (`VmRSS`).
  `GET /info` returns it; the page asks every 5 seconds and after each request. The total is
  split in two, from the cgroup's `memory.stat` (or `RssAnon` and `RssFile` of the process):
  - **process** (`anonBytes`): heap and stacks, kept as long as the backend runs. This is the
    cost that matters, and the one the server budget is about.
  - **cached files** (`fileBytes`): pages of the binary, the runtime, the libraries and the
    database file read from disk. The kernel frees them as soon as the memory is needed
    elsewhere. This is why Bun looks heavy (its 82 MB binary) while using about 5 MB of its own.

  A file page is charged to whoever reads it first, so the deploy drops the page cache before
  starting the backends: each one is then charged for its own files.
- **Latency.** Every response carries `Server-Timing: app;dur=<ms>`, the time spent in the
  handler. The frontend times the whole request in the browser and posts both numbers to the
  page ([frontends/common/api.js](frontends/common/api.js)), which shows server time and network
  time apart.
- The demo runs on a free 1/8 OCPU virtual machine with 1 GB of RAM. Absolute numbers are noisy;
  the comparison between stacks is the point.

### Statistics

The page sends what it measures to `/api/ts/measurements`, and `#/stats` shows the median and
the 90th percentile of each series:

- every successful GET request: total, server and network time, per frontend and backend;
- every load of a frontend, read from the iframe's Performance Timeline: first contentful paint,
  load event, compressed size of its HTML, JavaScript and CSS, and its JavaScript memory
  (`performance.measureUserAgentSpecificMemory()`, Chromium only);
- each backend's `anonBytes` and `fileBytes` from `/info`, at most once a minute per visitor.

The database keeps only the latest 100 values of each series (a trigger in
[db/schema.sql](db/schema.sql)), so the table never grows. Anyone can send values, so the
backend checks every one: known frontend and backend ids, known metrics, times from 0 to 60 s,
whole bytes up to 16 GiB. The median shrugs off the odd wrong value.

Only the TypeScript backend stores and summarizes them: they are not part of the orders app, so
they are not in the contract and the other backends do not implement them. Their tests are in
[backends/ts/test/](backends/ts/test/), run by `make test-ts` on a throwaway database, never
against the public site. The page's own calls to this endpoint do not show up in the latency
panel.

## Known differences between backends

The suite pins down everything the frontends rely on. A few edge cases differ, each because of
what the language or library does by default, and are left visible on purpose:

- **Trimming the customer name.** TypeScript, PHP and Python strip Unicode spaces (no-break
  space included); Java's `strip()` keeps the no-break space; C++ strips ASCII whitespace only.
- **Length of the customer name.** TypeScript, Java and C# count UTF-16 units, PHP, C++ and
  Python count code points, like the database's own check. They differ only for characters
  outside the BMP, such as emoji.
- **`totalCents: 100.0`.** Accepted where JSON numbers follow JavaScript (TypeScript, Java, C#,
  C++), rejected by PHP, whose decoder keeps it a float, and by Pydantic in strict mode.
- **Odd URLs.** The C++ and .NET servers decode or normalise paths before the code sees them
  (`/orders/%31` is order 1 in C++, `/orders/` is the list in .NET). A malformed `%` escape in a
  query string is rejected by the JDK server before the Java code runs, with no JSON body.

## Deploy

Everything is built on the development machine; the server receives only `dist/`, the database
scripts and the configuration files in [deploy/](deploy/). No Docker, nothing compiled there.

On the server (Ubuntu 24.04, Caddy already running), once:

```bash
sudo apt install openjdk-21-jre-headless php8.3-fpm php8.3-sqlite3 python3 sqlite3 rsync
sudo systemctl disable --now php8.3-fpm   # StackOff runs its own PHP-FPM master
```

and add `import stackoff.caddy` to `/etc/caddy/Caddyfile`. Then, from the development machine,
with the write password in `.env`:

```bash
make release
STACKOFF_SSH=<ssh host> deploy/deploy.sh
```

[deploy/deploy.sh](deploy/deploy.sh) uploads a release to `~/stackoff-release` and runs
[deploy/install.sh](deploy/install.sh) there with `sudo`: it creates the `stackoff` user and the
database in `/var/lib/stackoff` on the first run, installs the files in `/opt/stackoff`, the
systemd units, `/etc/caddy/stackoff.caddy` and the password in `/etc/stackoff/stackoff.env`
(root only, read by systemd), restarts the backends, validates and reloads
Caddy, and prints the memory of every unit. It never edits other sites.

Each backend unit has a `MemoryMax=` and a shared sandbox
([deploy/systemd/stackoff-.service.d/common.conf](deploy/systemd/stackoff-.service.d/common.conf)):
read-only system, writable database directory only, network limited to localhost (a backend
taken over could reach neither the internet nor the VPN peers the server routes to). All the
units run in [stackoff.slice](deploy/systemd/stackoff.slice), capped at one of the two vCPUs. A timer restores the seed orders every night
at 04:00; visitors' orders are also capped at the latest 200 by the database itself.

## Layout

```text
contract/      OpenAPI contract, the single source of truth for the API
conformance/   test suite run against every backend
db/            schema (rules shared by all backends live here) and seed data
backends/      one folder per language
frontends/     shell page, one folder per frontend, and common/ shared by all four
tools/         backend runner and test runner, snippet extractor, dev server, pinned downloads
deploy/        Caddy block, systemd units, PHP-FPM pool, deploy and install scripts
.github/       CI: build everything, conformance suite against every backend
```

## License

MIT, see [LICENSE](LICENSE).
