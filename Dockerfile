# Stage 1: Build React web-ui
FROM docker.io/library/node:22-alpine AS web-builder
WORKDIR /build/web-ui
COPY web-ui/package.json web-ui/package-lock.json ./
RUN npm ci
COPY web-ui/ ./
RUN npm run build

# Stage 2: Build Rust hopfort-server with embedded web-ui/dist
FROM docker.io/library/rust:1.88-bookworm AS rust-builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY --from=web-builder /build/web-ui/dist ./web-ui/dist
RUN cargo build --release -p hopfort-server

# Stage 3: Minimal runtime image
FROM docker.io/library/debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 hopfort \
    && useradd --uid 10001 --gid 10001 --home-dir /data --shell /usr/sbin/nologin hopfort \
    && mkdir -p /data/recordings /data/backups /run/hopfort/rdp-drive \
    && chown -R hopfort:hopfort /data /run/hopfort \
    && chmod 0700 /run/hopfort

COPY --from=rust-builder /build/target/release/hopfort-server /usr/local/bin/hopfort-server

USER 10001:10001
WORKDIR /data
EXPOSE 8443 2222
ENTRYPOINT ["/usr/local/bin/hopfort-server"]

