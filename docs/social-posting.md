# Bluesky and Mastodon posting

`tools/ops/social-post.mjs` turns the latest office file into one short post. It is
dry-run by default and sends only when `--send` is passed and the platform
credentials exist.

## Credentials

| Platform | Variables |
| --- | --- |
| Bluesky | `BLUESKY_IDENTIFIER` (handle) and `BLUESKY_APP_PASSWORD` (app password, not the account password); optional `BLUESKY_SERVICE` |
| Mastodon | `MASTODON_INSTANCE` (for example `https://mastodon.social`) and `MASTODON_TOKEN` |

Set them as repository secrets/variables. The workflow does not fail when they
are absent; it reports a skip.

## Cadence

The `Announcements` workflow (`social` job) runs daily at 10:00 UTC. The tool records
`office|report_date` in `.cache/social-post-state.json` after a successful post,
so the same file is not announced twice. The cache restores that state between
runs.

To post a different file or test the copy:

```bash
node tools/ops/social-post.mjs                 # dry run
node tools/ops/social-post.mjs --send          # send to both configured platforms
node tools/ops/social-post.mjs --platform=bluesky --send
```

## Content rules

- Only the office, report date, decision count, approved/refused counts and the
  office page link.
- No application number, name, nationality or visitor-derived value.
- The post calls the tracker independent and unofficial.
