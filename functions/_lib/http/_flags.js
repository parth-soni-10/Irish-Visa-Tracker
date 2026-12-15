/**
 * Server-side feature flags.
 *
 * A flag is off only when the environment explicitly sets it to 0/false; a
 * missing value keeps the shipped default. This lets a feature ship on by
 * default and be disabled from the Pages environment without a deploy.
 */

export const FLAG_DEFAULTS = Object.freeze({
  watchFirst: true,
  askTracker: true,
  communitySubmissions: true,
  publicRoadmap: true,
});

const ENV_KEYS = Object.freeze({
  watchFirst: 'FLAG_WATCH_FIRST',
  askTracker: 'FLAG_ASK_TRACKER',
  communitySubmissions: 'FLAG_COMMUNITY_SUBMISSIONS',
  publicRoadmap: 'FLAG_PUBLIC_ROADMAP',
});

export function featureFlag(env, name) {
  if (!Object.prototype.hasOwnProperty.call(FLAG_DEFAULTS, name)) return false;
  const key = ENV_KEYS[name];
  const raw = env && env[key];
  if (raw === undefined || raw === null || raw === '') return FLAG_DEFAULTS[name];
  return raw === true || raw === 1 || raw === '1' || raw === 'true';
}

export function allFeatureFlags(env) {
  const flags = {};
  for (const name of Object.keys(FLAG_DEFAULTS)) flags[name] = featureFlag(env, name);
  return flags;
}
