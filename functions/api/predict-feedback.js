/**
 * Calibration readout for the visa timeline baseline.
 *
 * The old feedback form matched dates against retired community-timeline rows.
 * That source is closed, so POST is retired and returns 410. GET still serves
 * the verified calibration aggregate for the model card; the live community
 * comparison is on /accuracy.
 */

import { readCalibration } from '../_lib/data/calibration.js';
import { MODEL_METADATA } from './predict.js';

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

export async function onRequestPost() {
  return json({
    error: 'Calibration feedback is closed. The old community timeline form is retired. See /accuracy for the live community wait-time comparison.'
  }, 410);
}

export async function onRequestGet(context) {
  const { env } = context;
  if (!env.DB) return json({ error: 'Database not configured' }, 503);
  try {
    const calibration = await readCalibration(env, MODEL_METADATA.version);
    return json({ ok: true, calibration });
  } catch (error) {
    console.error('Prediction feedback aggregate failed:', error.message);
    return json({ error: 'Calibration feedback is unavailable' }, 503);
  }
}

export const onRequest = {
  POST: onRequestPost,
  GET: onRequestGet,
};
