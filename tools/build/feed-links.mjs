/**
 * Advertise the official-file feeds in every page head.
 *
 * The homepage already carried the two <link rel="alternate"> tags; content
 * pages did not. Feed readers and answer engines discover feeds per page, so
 * every built HTML page gets the same pair unless it already has them.
 */

import fs from 'node:fs';
import path from 'node:path';

const FEED_LINKS = [
  '<link rel="alternate" type="application/rss+xml" title="Irish visa official file feed" href="/feed.xml">',
  '<link rel="alternate" type="application/feed+json" title="Irish visa official file feed (JSON)" href="/official-file-feed.json">',
  '<link rel="alternate" type="application/rss+xml" title="Newest decision list per office" href="/feed">',
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

export function injectFeedLinks(distDir) {
  let changed = 0;
  for (const file of walk(distDir)) {
    const html = fs.readFileSync(file, 'utf8');
    if (!html.includes('</head>')) continue;
    // Compare the whole tag, not the href: a page that prints a download
    // link to the same file does not advertise it as an alternate feed.
    const missing = FEED_LINKS.filter((link) => !html.includes(link));
    if (!missing.length) continue;
    fs.writeFileSync(file, html.replace('</head>', `${missing.join('\n')}\n</head>`));
    changed += 1;
  }
  return { changed };
}
