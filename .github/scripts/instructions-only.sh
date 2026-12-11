#!/usr/bin/env bash
# Compare both sides of renames. An unreadable base must run all checks.
set -euo pipefail
git diff --quiet --no-renames "$1" "$2" -- . \
  ':(exclude)AGENTS.md' ':(exclude)CLAUDE.md' \
  ':(exclude)docs/agents/project.md' ':(exclude)docs/test-quality.md'
