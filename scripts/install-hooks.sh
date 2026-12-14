#!/usr/bin/env bash
# One-shot per-clone setup. Points git at the in-repo .githooks/ directory so
# every pre-commit / commit-msg / pre-push hook in that directory takes effect.
#
# Usage:
#   ./scripts/install-hooks.sh
#
# Disable with:
#   git config --local --unset core.hooksPath

set -euo pipefail

if [[ -n ${GIT_DIR:-} || -n ${GIT_WORK_TREE:-} || -n ${GIT_CONFIG:-} ]]; then
  echo "error: run the installer without Git repository overrides" >&2
  exit 1
fi
script_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
repo_root="$(git rev-parse --show-toplevel)"
cd -- "$repo_root"
if [[ "$(pwd -P)" != "$script_root" ]]; then
  echo "error: run this checkout's installer from inside the same checkout" >&2
  exit 1
fi

if [[ ! -f .githooks/pre-commit || ! -x .githooks/pre-commit ]]; then
  echo "error: missing executable .githooks/pre-commit" >&2
  exit 1
fi

if existing="$(git config --get-all core.hooksPath)"; then
  if [[ "$existing" != .githooks ]]; then
    echo "error: core.hooksPath is already configured. Review it before changing hooks." >&2
    exit 1
  fi
  echo "Git already uses .githooks/."
else
  # Exit 1 means the key was absent. Other errors do not authorize a write.
  status=$?
  if [[ $status != 1 ]]; then exit "$status"; fi
  git config --local core.hooksPath .githooks
  echo "Git hooks installed from .githooks/."
fi
