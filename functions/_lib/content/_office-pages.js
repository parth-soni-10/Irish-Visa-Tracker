/**
 * Canonical public page for each official visa office.
 *
 * Both the calendar feed and the official-file feed expose these links, so keep
 * one mapping here rather than letting the two drift.
 */
export const OFFICE_PAGES = Object.freeze({
  'new-delhi': 'https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/',
  beijing: 'https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/',
  dublin: 'https://www.irishimmigration.ie/visa-decisions/',
  'abu-dhabi': 'https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/',
  abuja: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/',
  ankara: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/'
});
