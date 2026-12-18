/**
 * Pull request preview and publishing workflow contract.
 *
 *   node --test tests/preview-workflow.test.mjs
 *
 * These are static checks on the workflow files: the preview must stay a
 * separate, same-repository-only Cloudflare upload, and no scheduled data
 * workflow may bypass the protected publishing gate with a direct push.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const workflowsDir = new URL('../.github/workflows/', import.meta.url);
const preview = fs.readFileSync(new URL('preview.yml', workflowsDir), 'utf8');
const previewWithoutComments = preview.replace(/^\s*#.*$/gm, '');
const tests = fs.readFileSync(new URL('test.yml', workflowsDir), 'utf8');
const wranglerToml = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');

function tomlValue(source, key) {
  const match = source.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'm'));
  return match ? match[1].replace(/^["']|["']$/g, '') : '';
}

function d1Section(source) {
  const index = source.indexOf('[[d1_databases]]');
  return index === -1 ? '' : source.slice(index);
}

function trustedPreviewConfig() {
  const match = preview.match(/cat > wrangler\.toml <<'EOF'\r?\n([\s\S]*?)\r?\n\s*EOF/);
  assert.ok(match, 'preview must write a trusted wrangler.toml for the deploy job');
  return match[1].split(/\r?\n/).map((line) => line.trim()).join('\n');
}

test('preview is a separate pull_request workflow with sticky comments', () => {
  assert.match(preview, /^on:\s*\n\s+pull_request:/m);
  assert.doesNotMatch(previewWithoutComments, /pull_request_target/);
  assert.match(preview, /persist-credentials:\s*false/);
  assert.match(preview, /ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  // Same-repository PRs only, and never an automated data branch: those carry
  // observations and generated pages, and a GITHUB_TOKEN-created PR holds the
  // run for approval until it expires as a failed check.
  assert.match(
    preview,
    /if:\s*>-\s*\n\s+github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository\s*&&\s*\n\s+!startsWith\(github\.head_ref, 'data\/'\)/,
  );
  assert.match(preview, /permissions:\s*\n\s+contents:\s*read\s*\n\s+pull-requests:\s*write/);
  assert.match(preview, /concurrency:\s*\n\s+group:\s*preview-pr-\$\{\{\s*github\.event\.pull_request\.number\s*\}\}\s*\n\s+cancel-in-progress:\s*true/);
  assert.match(preview, /cloudflare-pages-preview/);
  assert.match(preview, /github\.rest\.issues\.updateComment/);
  assert.match(preview, /github\.rest\.issues\.createComment/);
});

test('preview builds its own tree and deploys the PR branch alias', () => {
  assert.match(preview, /npm ci --ignore-scripts/);
  assert.match(preview, /npm run build/);
  assert.match(preview, /SITE_ORIGIN:\s*https:\/\/pr-\$\{\{\s*github\.event\.pull_request\.number\s*\}\}\.irishvisaupdatetracker\.pages\.dev/);
  assert.match(preview, /--project-name=irishvisaupdatetracker/);
  assert.match(preview, /--branch="\$PREVIEW_BRANCH"/);
  assert.doesNotMatch(preview, /--branch=main/);
  assert.match(preview, /actions\/upload-artifact@[0-9a-f]{40}(?: # v\d+)?/);
});

test('preview build has no Cloudflare secret and deploy has no PR checkout', () => {
  const [buildPart, deployPart] = previewWithoutComments.split(/^  deploy:/m);
  assert.match(preview, /^  build:/m);
  assert.match(preview, /^  deploy:/m);
  assert.match(preview, /needs:\s*build/);
  assert.match(buildPart, /actions\/checkout@[0-9a-f]{40}(?: # v\d+)?/);
  assert.match(buildPart, /actions\/upload-artifact@[0-9a-f]{40}(?: # v\d+)?/);
  assert.match(buildPart, /path:\s*pages-dist/);
  assert.match(buildPart, /mv \.pages-dist pages-dist/);
  assert.match(buildPart, /test -f pages-dist\/_worker\.js/);
  assert.doesNotMatch(buildPart, /CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID/);
  assert.match(deployPart, /actions\/download-artifact@[0-9a-f]{40}(?: # v\d+)?/);
  assert.doesNotMatch(deployPart, /actions\/checkout/);
  assert.doesNotMatch(deployPart, /npm ci|npm run build/);
  assert.match(deployPart, /find pages-dist -type l/);
  assert.match(deployPart, /test -f pages-dist\/_worker\.js/);
  assert.match(deployPart, /CLOUDFLARE_API_TOKEN/);
});

test('a PR without Cloudflare credentials skips the preview instead of failing', () => {
  assert.match(preview, /deployed=false/);
  assert.match(preview, /if: steps\.deploy\.outputs\.deployed == 'true'/);
  assert.doesNotMatch(preview, /PR preview needs CLOUDFLARE_API_TOKEN/);
});

test('preview compiles Functions into the credential-isolated deploy artifact', () => {
  assert.match(preview, /pages functions build/);
  assert.match(preview, /--outdir "\$RUNNER_TEMP\/preview-functions"/);
  assert.doesNotMatch(preview, /nodejs_compat/);
  assert.match(preview, /mv "\$RUNNER_TEMP\/preview-functions\/index\.js" \.pages-dist\/_worker\.js/);
  assert.ok(
    preview.indexOf('pages functions build') > preview.indexOf('csp-inline-styles.mjs'),
    'the Functions bundle must be compiled after the CSP style hashes are aligned'
  );
  assert.match(preview, /database_name = "irish-visa-tracker-submissions"/);
});

test('preview deploys with a trusted Wrangler install outside the PR checkout', () => {
  assert.doesNotMatch(previewWithoutComments, /npx\s+wrangler@/);
  assert.match(preview, /RUNNER_TEMP\/wrangler/);
  assert.match(preview, /node_modules\/\.bin\/wrangler/);
  assert.match(preview, /npm install --ignore-scripts --no-save --package-lock=false wrangler@4\.170\.0/);
});

test('every Wrangler dev server runs in production mode', () => {
  const files = [
    ['test.yml', tests],
    ['playwright.config.js', fs.readFileSync(new URL('../playwright.config.js', import.meta.url), 'utf8')],
    ['playwright.visual.config.js', fs.readFileSync(new URL('../playwright.visual.config.js', import.meta.url), 'utf8')]
  ];
  for (const [name, body] of files) {
    const commands = body.split(/\r?\n/).filter((line) => /wrangler\S* pages dev/.test(line));
    assert.ok(commands.length > 0, `${name} should start a Wrangler dev server`);
    for (const command of commands) {
      assert.match(command, /--binding CF_PAGES_BRANCH=main/, `${name} must not run its local server in preview mode`);
    }
  }
});

test('the trusted preview config mirrors wrangler.toml runtime and D1 settings', () => {
  const trusted = trustedPreviewConfig();
  assert.equal(
    tomlValue(trusted, 'name'),
    tomlValue(wranglerToml, 'name'),
    'preview project name must match wrangler.toml'
  );
  assert.match(preview, new RegExp(`--project-name=${tomlValue(wranglerToml, 'name')}`));
  for (const key of ['compatibility_date', 'compatibility_flags']) {
    assert.equal(
      tomlValue(trusted, key),
      tomlValue(wranglerToml, key),
      `preview ${key} must match wrangler.toml`
    );
  }
  for (const key of ['binding', 'database_name', 'database_id']) {
    assert.equal(
      tomlValue(d1Section(trusted), key),
      tomlValue(d1Section(wranglerToml), key),
      `preview D1 ${key} must match wrangler.toml`
    );
  }
  assert.equal(tomlValue(trusted, 'pages_build_output_dir'), 'pages-dist');
  assert.equal(tomlValue(wranglerToml, 'pages_build_output_dir'), '.pages-dist');
  assert.match(preview, new RegExp(`--compatibility-date ${tomlValue(wranglerToml, 'compatibility_date')}`));
  assert.doesNotMatch(preview, /nodejs_compat/);
});

function jobBlock(job) {
  const lines = tests.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${job}:`);
  assert.ok(start >= 0, `${job} job missing`);
  const end = lines.findIndex((line, index) => index > start && /^  [a-z0-9-]+:/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

test('the Tests workflow keeps two required PR checks and the deep suites', () => {
  assert.match(tests, /^  pull_request:/m, 'the Tests workflow must run on pull requests');
  for (const job of ['test', 'chrome', 'accessibility', 'qa-sweep', 'e2e', 'webkit', 'lighthouse']) {
    assert.match(tests, new RegExp(`^  ${job}:`, 'm'), `${job} job missing`);
  }
  assert.doesNotMatch(tests, /^\s{2}preview:/m, 'preview deployment belongs in preview.yml');

  const testIf = jobBlock('test').split('\n').find((line) => line.trim().startsWith('if:')) || '';
  assert.match(testIf, /!inputs\.deploy_only/, 'a data publish must still skip the duplicate test job');
  assert.match(testIf, /needs\.changes\.outputs\.data_only != 'true'/, 'a data-only change skips the test suites');
  assert.doesNotMatch(testIf, /github\.event_name/, 'the test job is not narrowed by event name');
  assert.match(jobBlock('chrome'), /^    if:.*github\.event_name == 'pull_request'/m, 'chrome must remain a PR check');
  assert.match(
    jobBlock('chrome').split('\n').find((line) => line.trim().startsWith('if:')) || '',
    /github\.event_name == 'push'/,
    'chrome must run on push for branch protection on the merge commit'
  );

  for (const job of ['accessibility', 'qa-sweep', 'e2e', 'webkit', 'lighthouse']) {
    const block = jobBlock(job);
    const ifLine = block.split('\n').find((line) => line.trim().startsWith('if:')) || '';
    assert.doesNotMatch(ifLine, /pull_request/, `${job} must not run on PRs`);
    assert.match(ifLine, /github\.event_name == 'schedule'/, `${job} must run nightly`);
    assert.match(ifLine, /github\.ref != 'refs\/heads\/main'/, `${job} must run on manual branch dispatch`);
  }
});

test('the nightly browser suites build the tree their Playwright server serves', () => {
  // playwright.config.js serves `.pages-dist`. The e2e and webkit jobs used to
  // start the server on an unbuilt tree, so every request was a 404 and the run
  // died on "Timed out waiting 180000ms from config.webServer".
  const runs = { e2e: 'Run Chromium E2E', webkit: 'Run WebKit chrome tests' };
  for (const [job, step] of Object.entries(runs)) {
    const block = jobBlock(job);
    const build = block.indexOf('Build static assets');
    assert.ok(build >= 0, `${job} must build .pages-dist before Playwright serves it`);
    assert.ok(block.indexOf('npm run build') > build, `${job} must run npm run build`);
    assert.ok(build < block.indexOf(step), `${job} must build before it runs the tests`);
    assert.match(
      block,
      /SITE_ORIGIN: \$\{\{ vars\.SITE_ORIGIN \|\| vars\.APP_BASE_URL \|\| '' \}\}/,
      `${job} must build with the same site origin as the other jobs`
    );
  }
});

test('main pushes deploy on the fast test job without repeating browser suites', () => {
  const deploy = jobBlock('deploy');
  const deployIf = deploy.split('\n').find((line) => line.trim().startsWith('if:')) || '';
  assert.match(deploy, /needs: \[changes, test, data-sanity\]/, 'the main push deploy must need the code test job or the data sanity job');
  assert.match(deployIf, /needs\.data-sanity\.result == 'success'/, 'a data-only push deploys after the light check');
  assert.match(deployIf, /github\.event_name == 'push'/, 'a main push must deploy');
  assert.match(deployIf, /github\.event_name == 'workflow_dispatch'/, 'a main dispatch must deploy');
  assert.match(deployIf, /github\.ref == 'refs\/heads\/main'/, 'deploy must stay main-only');
  assert.doesNotMatch(deployIf, /pull_request/, 'deploy must never run on a pull request');
});

test('no workflow bypasses the protected data-publishing gate with a direct push', () => {
  for (const name of fs.readdirSync(workflowsDir).filter((entry) => entry.endsWith('.yml'))) {
    const body = fs.readFileSync(new URL(name, workflowsDir), 'utf8');
    assert.doesNotMatch(
      body,
      /^\s*git(?:\s+-C\s+\S+)?\s+push\b/m,
      `${name} must publish through tools/ops/publish-data-pr.sh`
    );
  }
});
