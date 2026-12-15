/**
 * Playwright global setup: refuse a server that is not serving the built site.
 *
 * With no E2E_BASE_URL, Playwright starts `.pages-dist` on a free port. When a
 * server already exists (CI starts one, or a developer sets E2E_BASE_URL), this
 * check compares `/` with `.pages-dist/index.html` before any test runs. A
 * source-tree dev server on an old fixed port then fails loudly instead of
 * producing a green run against the wrong page.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const DIST_INDEX = path.resolve('.pages-dist', 'index.html');

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export default async function assertBuiltSite(config) {
  const baseURL = config.projects.map((project) => project.use?.baseURL).find(Boolean)
    || config.use?.baseURL;
  if (!baseURL) return;

  let built;
  try {
    built = await fs.readFile(DIST_INDEX, 'utf8');
  } catch (error) {
    throw new Error(
      `The browser tests need the built site, but ${DIST_INDEX} is not readable. `
      + `Run "npm run build" first. (${errorMessage(error)})`,
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response;
  let served;
  try {
    response = await fetch(new URL('/', baseURL), { signal: controller.signal });
    served = await response.text();
  } catch (error) {
    throw new Error(
      `The browser tests could not read ${baseURL}/. `
      + 'If E2E_BASE_URL is set, start that server on the built site with '
      + '"npx wrangler pages dev .pages-dist --binding CF_PAGES_BRANCH=main". Unset E2E_BASE_URL to let '
      + `Playwright start its own server. (${errorMessage(error)})`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new Error(
      `The browser tests read ${baseURL}/ and got HTTP ${response.status}. `
      + 'Start the built site with "npx wrangler pages dev .pages-dist --binding CF_PAGES_BRANCH=main", or '
      + 'unset E2E_BASE_URL so Playwright starts its own server.',
    );
  }

  if (served !== built) {
    throw new Error(
      `The server at ${baseURL} is not serving the site built in .pages-dist.\n`
      + `It returned ${served.length} bytes for /; .pages-dist/index.html is ${built.length} bytes.\n`
      + 'Do not point E2E_BASE_URL at a dev server that serves the source tree. '
      + 'Unset E2E_BASE_URL to let Playwright start its own server on a free port, '
      + 'or restart the server with "npx wrangler pages dev .pages-dist --binding CF_PAGES_BRANCH=main".',
    );
  }

  console.log(`Browser tests use the built site at ${baseURL}.`);
}
