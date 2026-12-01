/**
 * Allow the inlined <style> hashes in a Content-Security-Policy text.
 *
 * Pages applies the built `_headers` policy to the static HTML it serves, and
 * that copy is what the browser enforces on the homepage: the router's own
 * header only covers responses the router writes. When the hashes were missing
 * from `_headers` the ~217 KiB stylesheet the build inlines was refused, and the
 * home page rendered with no CSS at all.
 *
 * Re-running is safe: an existing hash list after `style-src-elem 'self'` is
 * replaced rather than extended.
 */
export function withInlineStyleHashes(policyText, hashes) {
  const list = hashes.filter(Boolean);
  if (!list.length) return policyText;
  const quoted = list.map((hash) => `'${hash}'`).join(' ');
  return policyText.replace(
    /(style-src-elem )'self'(?: 'sha256-[^']*')*/g,
    (_match, prefix) => `${prefix}'self' ${quoted}`
  );
}
