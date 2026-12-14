/**
 * One office-name lookup for every surface.
 *
 * The calendar feeds each resolved a slug to a display name themselves, with
 * two argument orders and two fallbacks. The lookup now lives here: the stored
 * manifest name wins, the published schedule name is the fallback, and the slug
 * itself is the last resort. A slug can never resolve to a different name in
 * the two calendar feeds.
 */

import { scheduleFor } from './publication-schedule.js';

export function officeName(slug, manifest) {
  const offices = Array.isArray(manifest && manifest.offices) ? manifest.offices : [];
  const match = offices.find((office) => office && office.slug === slug);
  return (match && match.name) || (scheduleFor(slug) && scheduleFor(slug).name) || slug;
}
