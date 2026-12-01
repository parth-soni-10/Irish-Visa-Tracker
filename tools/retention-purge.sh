#!/usr/bin/env bash
# Shared by the scheduled scrape step and the manual retention workflow.
# The endpoint returns 500 with ok:false when any count or delete fails, or
# when a table finds expired rows but deletes none, so a green run means every
# table was actually pruned.
set -euo pipefail

if [[ -z "${RETENTION_SECRET:-}" ]]; then
  echo "::error::ALERTS_CRON_SECRET / SCRAPER_CRON_SECRET is not configured; expired form and aggregate rows cannot be pruned."
  exit 1
fi

if [[ -z "${APP_BASE_URL:-}" ]]; then
  echo "::error::APP_BASE_URL is not configured."
  exit 1
fi

endpoint="${APP_BASE_URL%/}/api/admin/retention"
if ! response=$(curl --fail-with-body --silent --show-error \
  --retry 3 --retry-delay 10 --max-time 60 \
  -X POST \
  -H "X-Cron-Secret: ${RETENTION_SECRET}" \
  -H "Accept: application/json" \
  "${endpoint}"); then
  printf '%s\n' "${response:-}"
  echo "::error::Retention endpoint did not return a successful response"
  exit 1
fi

printf '%s\n' "${response}"
if ! printf '%s' "${response}" | jq -e '.ok == true' > /dev/null; then
  echo "::error::Retention endpoint did not confirm the purge"
  exit 1
fi
