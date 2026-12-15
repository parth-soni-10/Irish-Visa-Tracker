import assert from 'node:assert/strict';
import { test } from 'node:test';

import { probeSearch } from '../tools/qa/latency-probe.mjs';

test('the latency probe records the colo and percentiles', async () => {
  let call = 0;
  const fetchImpl = async () => {
    call += 1;
    const colo = call === 1 ? 'DUB' : 'LHR';
    return new Response(JSON.stringify({ success: true, results: [] }), {
      status: 200,
      headers: { 'CF-Ray': `8a0000000000-${colo}`, 'X-Search-Cache': 'MISS' },
    });
  };
  const report = await probeSearch({
    baseUrl: 'https://test.example',
    samples: 4,
    numbers: ['12345678', '12345679'],
    fetchImpl,
  });
  assert.equal(report.overall.samples, 4);
  assert.equal(report.overall.errors, 0);
  assert.ok(Number.isFinite(report.overall.p50));
  assert.ok(report.overall.p95 >= report.overall.p50);
  assert.ok(report.by_colo.DUB);
  assert.ok(report.by_colo.LHR);
  assert.equal(report.samples[0].colo, 'DUB');
});

test('the latency probe counts failures instead of throwing', async () => {
  const report = await probeSearch({
    baseUrl: 'https://test.example',
    samples: 2,
    numbers: ['12345678'],
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.equal(report.overall.errors, 2);
  assert.equal(report.samples.length, 2);
});
