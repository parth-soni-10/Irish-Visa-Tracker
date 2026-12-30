/**
 * The one office list every tool and function reads.
 *
 * Order follows data/data_manifest.json. Per-office content still lives beside
 * each consumer, but the set and order of slugs come from here.
 */

export const OFFICES = Object.freeze([
  { slug: 'new-delhi', name: 'New Delhi', kind: 'cumulative', snapshot: false, weekly: false, sourceUrl: 'https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/' },
  { slug: 'beijing', name: 'Beijing', kind: 'cumulative', snapshot: true, weekly: false, sourceUrl: 'https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/' },
  { slug: 'abu-dhabi', name: 'Abu Dhabi', kind: 'weekly', snapshot: false, weekly: true, sourceUrl: 'https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/' },
  { slug: 'abuja', name: 'Abuja', kind: 'weekly', snapshot: false, weekly: true, sourceUrl: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/' },
  { slug: 'ankara', name: 'Ankara', kind: 'weekly', snapshot: false, weekly: true, sourceUrl: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/' },
  { slug: 'dublin', name: 'Dublin', kind: 'snapshot', snapshot: true, weekly: false, sourceUrl: 'https://www.irishimmigration.ie/visa-decisions/' },
].map((office) => Object.freeze({
  ...office,
  file: `embassy-${office.slug}.json`,
  page: `${office.slug}-visa-decisions.html`,
  route: `/${office.slug}-visa-decisions`,
})));

export const OFFICE_SLUGS = Object.freeze(OFFICES.map((office) => office.slug));
export const OFFICE_FILES = Object.freeze(OFFICES.map((office) => office.file));
export const OFFICE_PAGES = Object.freeze(OFFICES.map((office) => office.page));
export const OFFICE_ROUTES = Object.freeze(OFFICES.map((office) => office.route));
export const WEEKLY_OFFICE_SLUGS = Object.freeze(OFFICES.filter((office) => office.weekly).map((office) => office.slug));
export const SNAPSHOT_OFFICE_SLUGS = Object.freeze(OFFICES.filter((office) => office.snapshot).map((office) => office.slug));
export const OFFICE_BY_SLUG = Object.freeze(Object.fromEntries(OFFICES.map((office) => [office.slug, office])));
export const OFFICE_NAMES = Object.freeze(Object.fromEntries(OFFICES.map((office) => [office.slug, office.name])));

export function isOfficeSlug(value) {
  return OFFICE_SLUGS.includes(String(value));
}
