#!/bin/sh
# ^ "Shebang": tells the OS to run this file with sh (the POSIX shell).

# Usage: ./scripts/test.sh [vitest options for the app tests]
#   e.g. ./scripts/test.sh -t camera
# Runs the tests, lints and dependency audits of .github/workflows/ci.yml on this machine.
# It builds no installer and does not change your source files.

# Stop the whole script as soon as any command fails (exits non-zero).
set -e

# ---------------------------------------------------------------------------
# Colors
# ---------------------------------------------------------------------------
# ANSI escape codes: 32 = green, 31 = red, 33 = yellow, 1 = bold, 0 = reset.
# [ -t 1 ] is true when stdout is a terminal. When output is redirected to a
# file, we skip colors so the file stays clean.
if [ -t 1 ]; then
    GREEN=$(printf '\033[32m')
    RED=$(printf '\033[31m')
    YELLOW=$(printf '\033[33m')
    BOLD=$(printf '\033[1m')
    RESET=$(printf '\033[0m')
else
    GREEN=; RED=; YELLOW=; BOLD=; RESET=
fi

# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
# ok "text"   -> prints a green check mark followed by the text.
ok() { printf '%s✔%s %s\n' "$GREEN" "$RESET" "$1"; }

# warn "text" -> prints a yellow exclamation mark followed by the text.
warn() { printf '%s!%s %s\n' "$YELLOW" "$RESET" "$1"; }

# fail "text" -> prints a red cross followed by the text, to stderr.
fail() { printf '%s✘%s %s\n' "$RED" "$RESET" "$1" >&2; }

# step "label" command arg1 arg2 ...
# Prints the label, runs the command with its output visible, and stops the
# script if it fails.
step() {
    label=$1
    shift
    printf '\n%s%s%s\n' "$BOLD" "$label" "$RESET"
    if "$@"; then
        ok "$label"
    else
        fail "$label"
        exit 1
    fi
}

# ---------------------------------------------------------------------------
# Check what is needed
# ---------------------------------------------------------------------------
# Move to the project root (the parent of this script's folder), so the
# script works no matter which folder you run it from.
cd "$(dirname "$0")/.."

for tool in pnpm cargo cargo-audit cargo-deny; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        fail "$tool is not installed (cargo tools: cargo install cargo-audit cargo-deny)."
        exit 1
    fi
done

# Windows has "python"; many Linux systems only have "python3".
if python -V >/dev/null 2>&1; then PYTHON=python; else PYTHON=python3; fi

# The Rust code embeds the built web app, so it cannot compile without app/dist.
if [ ! -f app/dist/index.html ]; then
    fail "app/dist is missing. Create it once with: pnpm --filter app build:web"
    exit 1
fi

# With the pinned ffmpeg and Chromium present, the real export tests use them, as CI does on Windows.
tools=app/src-tauri/resources/tools
if [ -f "$tools/ffmpeg/ffmpeg.exe" ] && [ -f "$tools/chromium/chrome-headless-shell.exe" ]; then
    # "pwd -W" gives a Windows path (C:/...) in Git Bash
    root=$(pwd -W 2>/dev/null || pwd)
    export VLAMAZ_FFMPEG="$root/$tools/ffmpeg/ffmpeg.exe"
    export VLAMAZ_CHROMIUM="$root/$tools/chromium/chrome-headless-shell.exe"
fi

# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------
step "Motion SDK tests" pnpm --filter @vlamaz/motion-sdk test
step "App typecheck"    pnpm --filter app typecheck
# "$@" passes any extra arguments of this script on to vitest.
step "App tests"        pnpm --filter app test "$@"
step "Rust format"      cargo fmt --all -- --check
step "Rust lints"       cargo clippy --workspace --all-targets --locked -- -D warnings
step "Rust tests"       cargo test --locked --workspace

# ---------------------------------------------------------------------------
# Dependency audits (they need the network)
# ---------------------------------------------------------------------------
step "pnpm audit"  pnpm audit --audit-level high
step "cargo audit" cargo audit
step "cargo deny"  cargo deny --log-level error check bans licenses sources

# ---------------------------------------------------------------------------
# Build scripts
# ---------------------------------------------------------------------------
check_shell() {
    for script in scripts/*.sh; do
        bash -n "$script" || return 1
    done
    if command -v shellcheck >/dev/null 2>&1; then
        shellcheck --severity=warning scripts/*.sh
    else
        warn "shellcheck is not installed, so only the syntax was checked (GitHub runs it)."
    fi
}

check_tools_lock() {
    "$PYTHON" -I - <<'EOF'
import json, re
lock = json.load(open("tools/tools.lock.json", encoding="utf-8"))
bad = [f'{t["id"]} {t["platform"]}' for t in lock["tools"]
       if not t["url"].startswith("https://") or not re.fullmatch(r"[0-9a-f]{64}", t["sha256"])]
if bad:
    raise SystemExit("url not https or sha256 malformed: " + ", ".join(bad))
EOF
}

step "Shell scripts"      check_shell
step "Download helper"    "$PYTHON" -I scripts/lib/fetch_tools.py --self-test
step "Packaging helper"   "$PYTHON" -I scripts/lib/package.py self-test
step "Pinned tools list"  check_tools_lock

printf '\n%s%sAll checks passed.%s\n' "$BOLD" "$GREEN" "$RESET"
