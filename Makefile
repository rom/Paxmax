# Paxmax build helpers. The binary is static (CGO_ENABLED=0), which the
# in-process sandbox requires.

BIN      ?= bin/paxmax
VERSION  ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
COMMIT   ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
DATE     ?= $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
PKG      := github.com/rom/paxmax/internal/version
LDFLAGS  := -s -w -X $(PKG).Version=$(VERSION) -X $(PKG).Commit=$(COMMIT) -X $(PKG).Date=$(DATE)
GO       ?= go
export CGO_ENABLED=0

.PHONY: all build run dev test vet js-check simulate check clean certs docker

all: build

build:
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN) ./cmd/paxmax

run: build
	./$(BIN) --data-dir ./data

# Serve the web client from disk so edits show up on reload.
dev: build
	./$(BIN) --data-dir ./data --web-dir ./web --log-level debug

test:
	$(GO) test ./...

vet:
	$(GO) vet ./...

js-check:
	@for f in web/js/*.js; do node --check $$f || exit 1; done
	node --test tools/i18n.test.mjs
	node tools/mazecheck.mjs

# Headless bot playthrough of N levels on every difficulty.
simulate:
	node tools/simulate.mjs 4 large
	node tools/simulate.mjs 6 medium
	node tools/simulate.mjs 8 small

check: vet test js-check

certs:
	./scripts/gen-selfsigned.sh -o ./certs

docker:
	docker build -f deploy/docker/Dockerfile -t paxmax:$(VERSION) .

clean:
	rm -rf bin
