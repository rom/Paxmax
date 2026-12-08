# syntax=docker/dockerfile:1
#
# Paxmax container image.
#
# Build from the REPOSITORY ROOT (the build context must contain go.mod):
#   docker build -f deploy/docker/Dockerfile -t paxmax .
#   docker build -f deploy/docker/Dockerfile --build-arg VERSION=1.2.3 -t paxmax:1.2.3 .
# Run:
#   docker run --rm -p 8080:8080 -v paxmax-data:/data --read-only --cap-drop ALL \
#       --security-opt no-new-privileges paxmax
# or use deploy/docker/docker-compose.yml.
#
# The final image is distroless/static: no shell, no package manager, just the
# static binary, CA certificates, tzdata and a passwd entry for "nonroot"
# (UID/GID 65532). To go even smaller, replace the final FROM with "scratch"
# -- paxmax needs nothing else at runtime.

ARG GO_VERSION=1.24

# ---------------------------------------------------------------------------
# Build stage
# ---------------------------------------------------------------------------
FROM golang:${GO_VERSION} AS build

WORKDIR /src

# Download modules first so this layer is cached across source edits.
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download && go mod verify

COPY . .

ARG VERSION=dev
ARG COMMIT=unknown
ARG BUILD_DATE=unknown
# CGO_ENABLED=0  -> fully static binary, runs on scratch/distroless
# -trimpath      -> no local file system paths embedded in the binary
# -s -w          -> strip symbol table and DWARF debug info
# -buildvcs=false: .git is usually not in the build context
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build \
        -trimpath -buildvcs=false \
        -ldflags "-s -w \
            -X github.com/rom/paxmax/internal/version.Version=${VERSION} \
            -X github.com/rom/paxmax/internal/version.Commit=${COMMIT} \
            -X github.com/rom/paxmax/internal/version.Date=${BUILD_DATE}" \
        -o /out/paxmax ./cmd/paxmax \
    && /out/paxmax --version

# Pre-create the data directory owned by the runtime user. Docker copies the
# image's /data (including ownership) into a fresh named volume, so the
# non-root process can write scores.json without any chown at runtime.
RUN mkdir -p /out/data && chown 65532:65532 /out/data && chmod 0700 /out/data

# ---------------------------------------------------------------------------
# Runtime stage
# ---------------------------------------------------------------------------
FROM gcr.io/distroless/static:nonroot

LABEL org.opencontainers.image.title="paxmax" \
      org.opencontainers.image.description="Paxmax maze game server" \
      org.opencontainers.image.source="https://github.com/rom/paxmax"

COPY --from=build /out/paxmax /paxmax
COPY --from=build --chown=65532:65532 /out/data /data

# Unprivileged (distroless "nonroot"). Listens on 8080, so no capabilities
# are needed; publish it on 80/443 with -p 443:8080 if desired.
USER 65532:65532
EXPOSE 8080
VOLUME /data

# Configuration: either flags appended to `docker run ... paxmax <flags>`,
# or mount a config file and add: --config /etc/paxmax/paxmax.yaml
# (e.g. -v ./paxmax.yaml:/etc/paxmax/paxmax.yaml:ro).
# TLS: mount certs read-only and pass --tls --tls-cert ... --tls-key ...
#
# No HEALTHCHECK: the image has no shell/curl. Use your orchestrator's HTTP
# probe against :8080 instead.
ENTRYPOINT ["/paxmax", "--data-dir", "/data"]
