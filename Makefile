# StackOff: everything is built here, on the development machine.
# The server only receives what lands in dist/ (binaries, jars, PHP sources, static files).

DB ?= data/stackoff.db
BACKENDS := ts php java dotnet cpp python
FRONTENDS := js ts react angular

.PHONY: help setup check db snippets clean build test www dev shell release $(addprefix run-,$(BACKENDS)) \
        $(addprefix test-,$(BACKENDS)) $(addprefix build-,$(BACKENDS)) $(addprefix fe-,$(FRONTENDS))

help:
	@echo "make db              create or reset $(DB) (schema + seed)"
	@echo "make run-<backend>   run one backend on its local port ($(BACKENDS))"
	@echo "make test-<backend>  conformance suite against one backend"
	@echo "make test            conformance suite against every backend"
	@echo "make build-<backend> build one backend into dist/<backend>/"
	@echo "make build           build every backend"
	@echo "make www             shell page, frontends and snippets into dist/www/"
	@echo "make release         everything deploy/deploy.sh ships: make build + make www"
	@echo "make dev             build dist/www and serve it on 127.0.0.1:9100, /api/<backend>/ proxied"
	@echo "make check           type-check the code outside the React and Angular apps, JS included"
	@echo "make snippets        dist/www/snippets.json from the @snippet markers"
	@echo "make clean           remove dist/ and data/"

setup: node_modules

node_modules: package.json
	bun install
	@touch node_modules

check: setup
	bunx tsc -p tsconfig.json

db:
	bun tools/init-db.ts $(DB)

snippets: setup
	bun tools/extract-snippets.ts

www: shell $(addprefix fe-,$(FRONTENDS)) snippets

release: build www

dev: www
	bun tools/dev-server.ts

# Hashed file names change at every build: remove the previous ones first.
shell:
	mkdir -p dist/www && find dist/www -maxdepth 1 -type f ! -name snippets.json -delete
	bun build frontends/shell/index.html --outdir dist/www --minify
	cp frontends/shell/favicon.svg dist/www/favicon.svg # unhashed copy for the Angular app

# React and Angular need Node 24 (nvm use 24); npm ci installs exactly what package-lock.json pins.
fe-react fe-angular: fe-%:
	@node -e 'process.exit(Number(process.versions.node.split(".")[0] < 24))' || { echo "Node 24 or newer is needed: run nvm use 24" >&2; exit 1; }
	cd frontends/$* && { [ -d node_modules ] || npm ci; } && npm run build

# No build for the HTML + JS frontend: its files and the shared modules are copied as they are,
# keeping the same relative paths (fe/js/ imports ../common/).
fe-js:
	rm -rf dist/www/fe/js dist/www/fe/common
	mkdir -p dist/www/fe/js dist/www/fe/common
	cp frontends/js/index.html frontends/js/main.js dist/www/fe/js/
	cp frontends/common/*.js frontends/common/app.css dist/www/fe/common/

fe-ts:
	rm -rf dist/www/fe/ts
	bun build frontends/ts/index.html --outdir dist/www/fe/ts --minify

build: $(addprefix build-,$(BACKENDS))

test: $(addprefix test-,$(BACKENDS))

# Interpreted backends run from source; compiled ones from dist/, so build them first.
run-ts run-php:
	DB_PATH=$(DB) tools/backend.sh run $(@:run-%=%)
run-java run-dotnet run-cpp run-python: run-%: build-%
	DB_PATH=$(DB) tools/backend.sh run $*

test-ts test-php:
	tools/backend.sh test $(@:test-%=%)
test-java test-dotnet test-cpp test-python: test-%: build-%
	tools/backend.sh test $*

build-ts:
	bun build backends/ts/src/server.ts --compile --minify --target=bun-linux-x64 --outfile dist/ts/stackoff-ts

build-php:
	mkdir -p dist/php
	cp backends/php/index.php dist/php/

build-java:
	backends/java/build.sh

build-dotnet:
	# The trailing slash matters: SDK 10.0.115 rejects an output path ending in "/dotnet" without it.
	dotnet publish backends/dotnet/StackOff.csproj -c Release -r linux-x64 -o dist/dotnet/

build-cpp:
	$(MAKE) -C backends/cpp

# The packages are installed here, for the server's platform (Linux x86_64, CPython 3.12), from
# the hashes pinned in requirements.txt: the server only needs python3.
build-python:
	rm -rf dist/python
	uv pip install --quiet --target dist/python/lib --python-version 3.12 --python-platform x86_64-manylinux_2_28 \
		--only-binary :all: --require-hashes --no-deps -r backends/python/requirements.txt
	cp backends/python/server.py dist/python/

clean:
	rm -rf dist data
