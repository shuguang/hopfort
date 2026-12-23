# Default recipes for HopFort v1

default:
    @just --list

check-rust:
    cargo fmt --check
    cargo clippy --all-targets -- -D warnings
    cargo test --workspace

check-web:
    cd web-ui && npm run lint && npm run typecheck && npm run build

check: check-rust check-web

build-web:
    cd web-ui && npm run build

build: build-web
    cargo build --release -p hopfort-server

dev-web:
    cd web-ui && npm run dev

dev-server:
    cargo run -p hopfort-server

openapi url="http://127.0.0.1:8443/api/v1/openapi.json":
    curl -fsSL "{{url}}" -o web-ui/openapi.json
    cd web-ui && npx openapi-typescript openapi.json -o src/api/generated/schema.d.ts

