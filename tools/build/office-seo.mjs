// Office page search metadata. Both the checked-in page generator and the
// build-time injector read this map so the title/description do not drift.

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
 * Office search title: the query wording people type ("Ireland visa decisions
 * + office"), the real published count and the newest report date. The day
 * and month keep every title within 60 characters; the full year is in the
 * matching description with the phrase "Irish visa decision list" and the
 * "Not an approval rate" warning.
 */
export function officeTitle(slug, latest = '', decisions = 0, refused = null) {
  const entry = OFFICE_SEO[slug] || { place: 'Ireland' };
  const full = compactDate(latest);
  const short = full.replace(/ \d{4}$/, '');
  const count = Number(decisions);
  const lead = `Ireland visa decisions ${entry.place || 'Ireland'}`;
  if (full && Number.isFinite(count) && count > 0) {
    const countText = count.toLocaleString('en-IE');
    const withYear = `${lead}: ${countText} decisions, ${full}`;
    if (withYear.length <= 60) return withYear;
    return `${lead}: ${countText} decisions, ${short}`;
  }
  return short ? `${lead}: ${short}` : lead;
}

/**
 * What the newest published list holds, its date and its limit, in one
 * description under 160 characters. It leads with the office query, names the
 * official file date and keeps the warning that this is not an approval rate.
 */
export function officeDescription(slug, latest = '', decisions = 0, approved = 0, refused = 0) {
  const entry = OFFICE_SEO[slug] || { description: 'Published Irish visa decisions.' };
  const date = fullDate(latest);
  const count = Number(decisions);
  if (!date || !Number.isFinite(count) || count <= 0) return entry.description;
  const approvedCount = Number(approved) || 0;
  const refusedCount = Number(refused) || 0;
  return `Ireland visa decisions ${entry.place || 'Ireland'}: ` +
    `${count.toLocaleString('en-IE')} decisions in the ${date} official file, ` +
    `${approvedCount.toLocaleString('en-IE')} approved and ${refusedCount.toLocaleString('en-IE')} refused. Not an approval rate.`;
}
