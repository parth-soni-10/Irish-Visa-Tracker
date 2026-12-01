#!/usr/bin/env bash
# Shared by the scheduled scrape step and the manual retention workflow.
# Purges feedback rows, conversion events and rate-limit counters. The endpoint
# returns 500 with ok:false when any count or delete fails, or when a table
# deletes fewer rows than it found, so a green run means every table was
# actually pruned.
set -euo pipefail

if [[ -z "${RETENTION_SECRET:-}" ]]; then
  echo "::error::ALERTS_CRON_SECRET / SCRAPER_CRON_SECRET is not configured; expired feedback rows, conversion events and rate-limit counters cannot be pruned."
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
# The endpoint must fail on a missing count or delete result, but keep the
# workflow honest if it ever regresses to 200 with a null/short table count.
if ! printf '%s' "${response}" | jq -e '
  . as $r
  | $r.ok == true
    and ($r.found | type == "object")
    and ($r.deleted | type == "object")
    and (($r.found | length) > 0)
    and ($r.found | to_entries | all(.[];
      (.value | type) == "number"
      and ($r.deleted[.key] | type) == "number"
      and $r.deleted[.key] >= .value))
' > /dev/null; then
  echo "::error::Retention endpoint did not confirm a complete purge"
  exit 1
fi
