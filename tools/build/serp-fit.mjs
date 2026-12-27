// Shared SERP length limits. Every generated title and meta description is
// chosen from ordered honest variants: the most informative one that fits, or
// the short fallback with no numbers when the data is missing.
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

export function firstFitting(candidates, max) {
  const list = (Array.isArray(candidates) ? candidates : [candidates])
    .map((value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  for (const candidate of list) {
    if (candidate.length <= max) return candidate;
  }
  const last = list[list.length - 1] || '';
  if (last.length <= max) return last;
  return `${last.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export const fitTitle = (candidates) => firstFitting(candidates, TITLE_MAX);
export const fitDescription = (candidates) => firstFitting(candidates, DESCRIPTION_MAX);
