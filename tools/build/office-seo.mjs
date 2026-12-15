// Office page search metadata. Both the checked-in page generator and the
// build-time injector read this map so the title/description do not drift.
import { refusalFigure } from './office-refusal.mjs';

export const OFFICE_SEO = {
  'new-delhi': {
    title: 'New Delhi Irish visa decision list',
    description: 'Published New Delhi visa decisions, with approved and refused counts and a number search.',
    place: 'New Delhi',
    kind: 'file',
  },
  beijing: {
    title: 'Beijing Irish visa decision list',
    description: 'Published Beijing visa decisions, with approved and refused counts and a number search.',
    place: 'Beijing',
    kind: 'snapshot',
  },
  'abu-dhabi': {
    title: 'Abu Dhabi Irish visa decision list',
    description: 'Published Abu Dhabi visa decisions, with approved and refused counts and a number search.',
    place: 'Abu Dhabi',
    kind: 'file',
  },
  abuja: {
    title: 'Abuja Irish visa decision list',
    description: 'Published Abuja visa decisions, with approved and refused counts and a number search.',
    place: 'Abuja',
    kind: 'file',
  },
  ankara: {
    title: 'Ankara Irish visa decision list',
    description: 'Published Ankara visa decisions, with approved and refused counts and a number search.',
    place: 'Ankara',
    kind: 'file',
  },
  dublin: {
    title: 'Dublin Irish visa decision list',
    description: 'Published Dublin visa decisions, with approved and refused counts and a number search.',
    place: 'Dublin',
    kind: 'snapshot',
  },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A compact date for a search-result title, e.g. 27 Nov 2026. */
export function compactDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

/** A full date for a description, e.g. 27 November 2026. */
export function fullDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS_FULL[Number(match[2]) - 1]} ${match[1]}`;
}

/**
 * Office, the phrase people type ("visa decision list"), the real count and the
 * newest published date. Every office title stays under 60 characters; the
 * longest (New Delhi) is 56 with the current 46,384-row file.
 */
export function officeTitle(slug, latest = '', decisions = 0, refused = null) {
  const entry = OFFICE_SEO[slug] || { title: 'Irish visa decision list' };
  const date = compactDate(latest);
  const count = Number(decisions);
  if (Number.isFinite(count) && count > 0 && refused !== null && refused !== undefined) {
    const refusal = refusalFigure({ slug, decisions: count, refused, latest });
    return `${entry.title} — ${refusal.title}`;
  }
  if (date && Number.isFinite(count) && count > 0) {
    return `${entry.title} — ${count.toLocaleString('en-IE')}, ${date}`;
  }
  return date ? `${entry.title} — ${date}` : entry.title;
}

/**
 * What the newest published list holds, its date and its limit, in one
 * description under 160 characters. It states the office's own refusal rate
 * and keeps the warning that this is not an approval rate.
 */
export function officeDescription(slug, latest = '', decisions = 0, approved = 0, refused = 0) {
  const entry = OFFICE_SEO[slug] || { description: 'Published Irish visa decisions.' };
  const date = fullDate(latest);
  const count = Number(decisions);
  if (!date || !Number.isFinite(count) || count <= 0) return entry.description;
  const approvedCount = Number(approved) || 0;
  const refusedCount = Number(refused) || 0;
  const refusal = refusalFigure({ slug, decisions: count, refused: refusedCount, latest });
  const base = `The ${entry.place || 'office'} Irish visa decision list is dated ${date}: ` +
    `${count.toLocaleString('en-IE')} decisions, ${approvedCount.toLocaleString('en-IE')} approved and ` +
    `${refusedCount.toLocaleString('en-IE')} refused`;
  return refusal.firm
    ? `${base} (${refusal.rateText}). Not an approval rate.`
    : `${base}. Too few for a refusal rate. Not an approval rate.`;
}
