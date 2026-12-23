import { fetchDublinViaZenrows } from '../data/scrape-embassies.mjs';

try {
  const capture = await fetchDublinViaZenrows('https://www.irishimmigration.ie/visa-decisions/', {
    log: (line) => console.log(line),
  });
  console.log('SUCCESS', JSON.stringify({
    recordsTotal: capture.recordsTotal,
    rows: capture.rows,
    credits: capture.credits,
    requests: capture.requests,
    capturedAt: capture.capturedAt,
    mode: capture.mode,
  }));
} catch (error) {
  console.log('FAIL', error && error.message ? error.message : String(error));
  process.exitCode = 1;
}
