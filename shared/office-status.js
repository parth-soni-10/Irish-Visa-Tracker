/**
 * One office status type for every reader.
 *
 * Published data uses a small fixed set of status strings. Anything outside
 * that set is a typo or a producer bug, so it must fail instead of silently
 * becoming "unverified".
 */

export const OFFICE_STATUSES = Object.freeze(['official', 'unverified', 'ocr_required', 'error']);

export function parseOfficeStatus(value, fallback = 'official') {
  const raw = value === undefined || value === null || value === '' ? fallback : String(value);
  if (!OFFICE_STATUSES.includes(raw)) {
    throw new Error(`Unknown office status "${raw}"; expected one of ${OFFICE_STATUSES.join(', ')}.`);
  }
  return raw;
}

export function optionalOfficeStatus(value) {
  if (value === undefined || value === null || value === '') return '';
  return parseOfficeStatus(value);
}

/** Decision rows are either official or unverified; known error states stay
 *  unverified, and an unknown status string throws. */
export function sourceStatus(value, fallback = 'unverified') {
  const status = parseOfficeStatus(value, fallback);
  return status === 'official' ? 'official' : 'unverified';
}

export function officeSourceStatus(office) {
  const record = office || {};
  const raw = record.data_status !== undefined && record.data_status !== null && record.data_status !== ''
    ? record.data_status
    : record.status;
  return sourceStatus(raw, 'unverified');
}
