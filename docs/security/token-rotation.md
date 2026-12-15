# Token rotation after the admin dashboard removal

## Status (5 December 2026)

`ADMIN_DASHBOARD_TOKEN` was removed from the local `.dev.vars` on 5 December
2026. No route, function or workflow reads it. It was used only by the removed
admin dashboard and latency API; `/api/admin/latency` returns 404 and no source
file references the token. If the value was also stored in a secret store,
delete it there; there is no replacement because the route no longer exists.

`tools/qa/token-audit.mjs` checks names only and never prints a value:

```bash
node tools/qa/token-audit.mjs
```

## Rotation decision

Rotation is not required for an unused name unless the value may have been
exposed. The safe action is:

1. Confirm the name has no reference (`token-audit` says `UNUSED`).
2. Remove the line from `.dev.vars` locally.
3. Delete the value from the secret store if it was ever stored there.
4. Do not create a replacement for a route that no longer exists.

A production secret is rotated only with explicit authorization and with the
replacement created before the old value is revoked.

## If a real rotation is needed

1. Create the replacement in the provider console.
2. Update the GitHub environment secret or the Pages secret. Never commit it.
3. Deploy and run `node tools/qa/activation-preflight.mjs` and the monitor.
4. Revoke the old value.
5. Record the date and the affected surface in `docs/services.md`.

## Why the item was open

The item was recorded when the dashboard was removed, but rotation needs the
provider account. The code-side verification is complete; the remaining action
is a local cleanup or a secret-store deletion, and neither changes the site.
