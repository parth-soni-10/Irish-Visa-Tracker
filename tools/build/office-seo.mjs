// Office page search metadata. Both the checked-in page generator and the
// build-time injector read this map so the title/description do not drift.

import { TITLE_MAX, fitDescription, firstFitting } from './serp-fit.mjs';

export const OFFICE_SEO = {
  'new-delhi': {
    title: 'New Delhi Irish visa decision list',
    description: 'Ireland visa decision New Delhi and Ireland visa decisions Delhi: published decisions with approved and refused counts. Not an approval rate.',
    place: 'New Delhi',
    kind: 'file',
  },
  beijing: {
    title: 'Beijing Irish visa decision list',
    description: 'Published Beijing visa decisions, with approved and refused counts and a number search. Not an approval rate.',
    place: 'Beijing',
    kind: 'snapshot',
  },
  'abu-dhabi': {
    title: 'Abu Dhabi Irish visa decision list',
    description: 'Published Abu Dhabi visa decisions, with approved and refused counts and a number search. Not an approval rate.',
    place: 'Abu Dhabi',
    kind: 'file',
  },
  abuja: {
    title: 'Abuja Irish visa decision list',
    description: 'Published Abuja visa decisions, with approved and refused counts and a number search. Not an approval rate.',
    place: 'Abuja',
    kind: 'file',
  },
  ankara: {
    title: 'Ankara Irish visa decision list',
    description: 'Published Ankara visa decisions, with approved and refused counts and a number search. Not an approval rate.',
    place: 'Ankara',
    kind: 'file',
    weekly: true,
    country: 'Turkey',
  },
  dublin: {
    title: 'Dublin Irish visa decision list',
    description: 'Published Dublin visa decisions, with approved and refused counts and a number search. Not an approval rate.',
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
  if (slug === 'new-delhi') {
    // The two real query forms are split between singular and plural. The
    // title takes the higher-impression singular form with the real count and
    // newest date; the H1 and description carry both forms.
    const lead = 'Ireland visa decision New Delhi';
    const candidates = [];
    if (full && Number.isFinite(count) && count > 0) {
      const countText = count.toLocaleString('en-IE');
      candidates.push(`${lead}: ${countText} decisions, ${full}`);
      candidates.push(`${lead}: ${countText} decisions, ${short}`);
      candidates.push(`${lead}: ${countText} decisions`);
    }
    if (short) candidates.push(`${lead}: ${short}`);
    candidates.push(lead, `${lead} | Irish Visa Tracker`);
    return firstFitting(candidates, TITLE_MAX);
  }
  if (entry.weekly) {
    const officeName = entry.place || 'Ankara';
    const lead = `${officeName} visa decisions Ireland`;
    const candidates = [];
    if (full && Number.isFinite(count) && count > 0) {
      const countText = count.toLocaleString('en-IE');
      candidates.push(
        `${lead}: ${countText} decisions, ${full}`,
        `${lead}: ${countText} decisions, ${short}`,
        `${lead}: ${countText} decisions`,
      );
    }
    candidates.push(
      `${lead}`,
      `${lead}: weekly decisions`,
    );
    return firstFitting(candidates, TITLE_MAX);
  }
  const lead = `Ireland visa decisions ${entry.place || 'Ireland'}`;
  const candidates = [];
  if (full && Number.isFinite(count) && count > 0) {
    const countText = count.toLocaleString('en-IE');
    candidates.push(`${lead}: ${countText} decisions, ${full}`);
    candidates.push(`${lead}: ${countText} decisions, ${short}`);
    candidates.push(`${lead}: ${countText} decisions`);
  }
  if (short) candidates.push(`${lead}: ${short}`);
  candidates.push(`Irish visa decisions ${entry.place || 'Ireland'}`);
  candidates.push(`Irish visa decisions ${entry.place || 'Ireland'} | Tracker`);
  return firstFitting(candidates, TITLE_MAX);
}

/**
 * What the newest published list holds, its date and its limit, in one
 * description under 160 characters. It leads with the office query, names the
 * official file date and keeps the warning that this is not an approval rate.
 */
export function officeDescription(slug, latest = '', decisions = 0, approved = 0, refused = 0, checkedAt = '') {
  const entry = OFFICE_SEO[slug] || { description: 'Published Irish visa decisions. Not an approval rate.' };
  const fallback = entry.description;
  const date = fullDate(latest);
  const count = Number(decisions);
  if (slug === 'new-delhi') {
    if (!date || !Number.isFinite(count) || count <= 0) {
      return fitDescription([fallback, 'Ireland visa decision New Delhi and Ireland visa decisions Delhi. Not an approval rate.']);
    }
    const countText = count.toLocaleString('en-IE');
    const approvedText = (Number(approved) || 0).toLocaleString('en-IE');
    const refusedText = (Number(refused) || 0).toLocaleString('en-IE');
    return fitDescription([
      `Ireland visa decision New Delhi: ${countText} decisions, ${approvedText} approved, ${refusedText} refused, ${date}. Ireland visa decisions Delhi. Not an approval rate.`,
      `Ireland visa decision New Delhi: ${countText} decisions, ${date}. Ireland visa decisions Delhi. Not an approval rate.`,
      `Ireland visa decision New Delhi and Ireland visa decisions Delhi: ${countText} decisions, ${date}. Not an approval rate.`,
      fallback,
    ]);
  }
  if (entry.weekly) {
    const officeName = entry.place || 'Ankara';
    const lead = `${officeName} visa decisions Ireland`;
    const checked = compactDate(checkedAt);
    const checkedClause = checked ? ` Checked ${checked}.` : '';
    const candidates = [];
    if (date && Number.isFinite(count) && count > 0) {
      const countText = count.toLocaleString('en-IE');
      const shortDate = compactDate(latest);
      const approvedCount = Number(approved) || 0;
      const refusedCount = Number(refused) || 0;
      if (approvedCount + refusedCount > 0) {
        candidates.push(
          `${lead}: ${countText} decisions in the ${date} weekly file, ${approvedCount.toLocaleString('en-IE')} approved and ${refusedCount.toLocaleString('en-IE')} refused.${checkedClause} Not an approval rate.`,
        );
      }
      candidates.push(
        `${lead}: ${countText} decisions in the ${date} weekly file.${checkedClause} Not an approval rate.`,
        `${lead}: ${countText} decisions in the ${shortDate} weekly file.${checkedClause} Not an approval rate.`,
        `${lead}: ${countText} decisions.${checkedClause} Not an approval rate.`,
      );
    }
    candidates.push(
      `${lead}: weekly decisions from the ${officeName} office. No count by nationality. Not an approval rate.`,
      `${lead}: weekly decisions. Not an approval rate.`,
    );
    return fitDescription(candidates);
  }
  if (!date || !Number.isFinite(count) || count <= 0) return fitDescription([fallback, 'Published Irish visa decisions. Not an approval rate.']);
  const approvedCount = Number(approved) || 0;
  const refusedCount = Number(refused) || 0;
  const lead = `Ireland visa decisions ${entry.place || 'Ireland'}: `;
  const countText = count.toLocaleString('en-IE');
  const approvedText = approvedCount.toLocaleString('en-IE');
  const refusedText = refusedCount.toLocaleString('en-IE');
  return fitDescription([
    `${lead}${countText} decisions in the ${date} official file, ${approvedText} approved and ${refusedText} refused. Not an approval rate.`,
    `${lead}${countText} decisions in the ${date} file, ${approvedText} approved and ${refusedText} refused. Not an approval rate.`,
    `${lead}${countText} decisions in the ${date} file. Not an approval rate.`,
    `${lead}${countText} decisions, ${date}. Not an approval rate.`,
    `${lead}${date} official file. Not an approval rate.`,
    fallback,
    'Published Irish visa decisions. Not an approval rate.',
  ]);
}
