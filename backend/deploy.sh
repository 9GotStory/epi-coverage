#!/bin/bash
# Script to deploy to the EXACT SAME deployment ID to avoid breaking the frontend .env URL
# Issue #73: the production deployment ID must not live in a tracked file.
# It is read from the untracked backend/deploy.config.sh — copy deploy.config.example
# to deploy.config.sh to create it.
# Issue #207: fail-closed GAS deployment guards (Verification Gate, clean working tree,
# GAS upload manifest, verified Last Deployed Baseline, non-bypassable Governance-only
# refusal, and non-mutating --dry-run).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

exec node "${REPO_ROOT}/scripts/gas-deploy-guards.mjs" "$@"
