/**
 * What a published `data/source-contract-status.json` is allowed to say.
 *
 * The probe writes the status file even when it records a violation, and the
 * source-contract workflow publishes it through the protected data PR. The
 * suite therefore cannot require `success`: a recorded violation has to be able
 * to land, or the evidence never reaches main. It can only land as a coherent
 * record, though - a violation names its violations, a success carries none, and
 * the reliability view keeps calling a violation a failure (see
 * tools/data/reliability.mjs, which reads this same file as the stream's meta).
 *
 * The tests read this rule instead of restating it, so the invariant lives in
 * one place: tests/source-contract-all-offices.test.mjs.
 */

export const OUTCOMES = ['success', 'contract_violation'];

/**
 * Every reason the status file is not publishable; empty means coherent.
 * `status` is the parsed JSON, not the file path.
 */
export function statusProblems(status) {
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    return ['the source-contract status is not an object'];
  }
  const problems = [];
  const outcome = String(status.outcome || '');
  if (!OUTCOMES.includes(outcome)) {
    problems.push(`outcome "${outcome || '(missing)'}" is not one of ${OUTCOMES.join(', ')}`);
  }

  const violations = Array.isArray(status.violations) ? status.violations : null;
  const missing = Array.isArray(status.baseline_missing) ? status.baseline_missing : null;
  if (!violations) problems.push('violations must be an array');
  if (!missing) problems.push('baseline_missing must be an array');
  if (violations && violations.some((entry) => typeof entry !== 'string' || !entry.trim())) {
    problems.push('every violation must be a non-empty string');
  }

  if (outcome === 'success') {
    if (violations && violations.length) problems.push('a status carrying violations cannot claim success');
    if (missing && missing.length) problems.push('a status with a missing baseline cannot claim success');
    if (status.baseline_accepted !== true) problems.push('a successful probe must have an accepted baseline');
  }

  if (outcome === 'contract_violation' && violations && !violations.length) {
    problems.push('a contract_violation must name at least one violation');
  }

  // `baseline_accepted` answers one question; `baseline_missing` lists the
  // offices that made it false. They must agree in either outcome.
  if (missing && typeof status.baseline_accepted === 'boolean') {
    const expected = missing.length === 0;
    if (status.baseline_accepted !== expected) {
      problems.push(`baseline_accepted is ${status.baseline_accepted} but baseline_missing lists ${missing.length} office(s)`);
    }
  }

  return problems;
}
