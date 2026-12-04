#!/usr/bin/env bash
# Shared by the scheduled scrape step and the manual retention workflow.
# Purges feedback rows, conversion events and rate-limit counters. The direct
# D1 path and the fallback endpoint both fail when any count or delete fails,
# or when a table deletes fewer rows than it found, so a green run means every
# table was actually pruned.
set -euo pipefail

# Preferred path: query D1 directly from Actions. That removes the daily
# /api/admin/retention request and does not need the cron secret. The endpoint
# below stays as a fallback for deployments that have not added the API token.
if [[ -n "${CLOUDFLARE_API_TOKEN:-}" && -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  if node tools/d1-retention.mjs; then
    exit 0
  fi
  echo "::warning::Direct D1 purge failed; falling back to the authenticated endpoint."
fi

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
    and (($r.found | keys | sort) == ["apiMetrics", "clientErrors", "conversionEvents", "formSubmissions", "rateLimits"])
    and (($r.deleted | keys | sort) == ["apiMetrics", "clientErrors", "conversionEvents", "formSubmissions", "rateLimits"])
    and ($r.found | to_entries | all(.[];
      (.value | type) == "number"
      and ($r.deleted[.key] | type) == "number"
      and $r.deleted[.key] >= .value))
' > /dev/null; then
  echo "::error::Retention endpoint did not confirm a complete purge"
  exit 1
fi
