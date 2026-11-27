#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
command -v cargo >/dev/null || { printf '%s\n' 'Rust and Cargo are required.' >&2; exit 1; }
command -v bun >/dev/null || { printf '%s\n' 'Bun is required.' >&2; exit 1; }
cargo build --release --manifest-path "$ROOT/Cargo.toml" -p git-remote-permahub
bun install --frozen-lockfile --cwd "$ROOT"
mkdir -p "$ROOT/packages/cli/dist" "$HOME/.local/bin"
bun build --compile "$ROOT/packages/cli/src/index.ts" --outfile "$ROOT/packages/cli/dist/permahub"
install -m 755 "$ROOT/target/release/git-remote-permahub" "$HOME/.local/bin/git-remote-permahub"
install -m 755 "$ROOT/packages/cli/dist/permahub" "$HOME/.local/bin/permahub"
printf '%s\n' 'Installed permahub and git-remote-permahub in ~/.local/bin.' 'Ensure ~/.local/bin is on PATH, then run permahub init.'
