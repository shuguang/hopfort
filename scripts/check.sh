#!/usr/bin/env bash
# HopFort 统一工程质量门禁（本地验收与 CI 共用）
# 1. Rust 全仓 clippy 零警告 + 单元测试
# 2. Web UI ESLint 零警告 + TypeScript 类型检查 + 生产分包构建
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> [1/4] Rust Clippy (zero warnings)"
cargo clippy --workspace -- -D warnings

echo "==> [2/4] Rust Unit Tests"
cargo test --workspace

echo "==> [3/4] Web UI Lint (zero warnings) & Typecheck"
(cd web-ui && npm run lint && npm run typecheck)

echo "==> [4/4] Web UI Production Build"
(cd web-ui && npm run build)

echo "✅ All quality gates passed."

