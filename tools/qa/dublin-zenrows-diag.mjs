import fs from 'node:fs';

const key = String(process.env.ZENROWS_API_KEY || '').trim();
if (!key) {
  console.log('ZENROWS_API_KEY is not set');
  process.exit(1);
}
const target = 'https://www.irishimmigration.ie/visa-decisions/';
const query = new URLSearchParams({ apikey: key, url: target, mode: 'auto' });
const response = await fetch(`https://api.zenrows.com/v1/?${query.toString()}`, {
  headers: { 'User-Agent': 'Irish-Visa-Tracker-Diag/1.0', Accept: 'text/html,*/*' },
  signal: AbortSignal.timeout(240000),
});
const text = await response.text();
console.log('status', response.status, 'bytes', text.length, 'credits', response.headers.get('x-request-credits'));
fs.writeFileSync('zenrows-page.html', text);
const title = (text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
console.log('title', title.slice(0, 120));
console.log('has tablepress-22', text.includes('tablepress-22'));
console.log('has ssp', text.includes('/wp-json/tablepress/v1/ssp/'));
console.log('has data-tp-nonce', text.includes('data-tp-nonce'));
console.log('has DT_TP', text.includes('DT_TP'));
console.log('inline decision rows', (text.match(/<tr><td>\d{6,}<\/td><td>(?:Approved|Refused)<\/td><\/tr>/g) || []).length);
for (const match of text.matchAll(/ajax\s*:\s*['"]([^'"]+)['"]/g)) {
  try {
    const u = new URL(match[1], target);
    console.log('ajax', u.origin + u.pathname, 'queryKeys', [...u.searchParams.keys()].join(','));
  } catch {
    console.log('ajax', match[1].slice(0, 80));
  }
}
for (const match of text.matchAll(/[^"'\s<>]*wp-json\/tablepress[^"'\s<>]*/g)) {
  try {
    const u = new URL(match[0], target);
    console.log('tablepress-url', u.origin + u.pathname, 'queryKeys', [...u.searchParams.keys()].join(','));
  } catch {
    console.log('tablepress-url', match[0].slice(0, 80));
  }
}
const tables = [...text.matchAll(/<table\b[^>]*>/g)].map((m) => m[0].slice(0, 200));
console.log('tables', tables.length);
for (const t of tables.slice(0, 8)) console.log(' table', t);
console.log('challenge markers', /just a moment|attention required|performing security verification|checking your browser|cf-mitigated/i.test(text));
