#!/usr/bin/env bash
# Purge expired feedback rows, conversion events, client errors and rate-limit
# counters directly in D1. Shared by the scheduled scrape step and the manual
# retention workflow. There is no HTTP fallback: the purge talks to the
# database, and a green run means every table was actually pruned.
set -euo pipefail

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "::error::CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required to purge expired rows."
  exit 1
fi

node tools/data/d1-retention.mjs
