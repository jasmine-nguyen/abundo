/**
 * The Jest runs for a pull request (ABU-145). Every logic test always runs: several read
 * app or server files straight from disk, which --changedSince can't follow. The screen
 * project runs only the tests linked to the changed files, or in full when a shared test
 * file changed. Coverage and its floor run on main only (scripts/coverage-run-local.sh).
 *
 * Usage (CI): BASE_REF=<base branch> node scripts/pr-tests.js
 */

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');

const FULL_SUITE_FILES = [
  'jest.setup.js',
  'jest.config.js',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'babel.config.js',
  '.github/workflows/client-tests.yml',
  'scripts/pr-tests.js',
];
const FULL_SUITE_PREFIXES = ['src/__tests__/support/', '__mocks__/'];

const LOGIC_RUN = ['--selectProjects', 'logic', '--maxWorkers=2'];
const SCREEN_RUN = ['--selectProjects', 'screen', '--workerIdleMemoryLimit=512MB', '--maxWorkers=2'];

function needsFullScreenSuite(changedFiles) {
  return changedFiles.some(
    (file) => FULL_SUITE_FILES.includes(file) || FULL_SUITE_PREFIXES.some((prefix) => file.startsWith(prefix)),
  );
}

function prTestRuns(changedFiles, baseRef) {
  if (needsFullScreenSuite(changedFiles)) return [LOGIC_RUN, SCREEN_RUN];
  return [LOGIC_RUN, [...SCREEN_RUN, `--changedSince=origin/${baseRef}`, '--passWithNoTests']];
}

function main() {
  const baseRef = process.env.BASE_REF;
  if (!baseRef) {
    console.error('pr-tests: BASE_REF (the PR base branch) is not set.');
    process.exit(1);
  }

  const diff = execFileSync('git', ['diff', '--name-only', `origin/${baseRef}...HEAD`], { encoding: 'utf8' });
  const changedFiles = diff.split('\n').filter(Boolean);

  let decision = `Screen tests: only those linked to the changes against origin/${baseRef}.`;
  if (needsFullScreenSuite(changedFiles)) {
    decision = 'Screen tests: full suite, because a shared test file changed.';
  }
  console.log(`All logic tests run. ${decision}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `All logic tests run. ${decision}\n`);
  }

  let failed = false;
  for (const args of prTestRuns(changedFiles, baseRef)) {
    const result = spawnSync('npx', ['jest', ...args], {
      stdio: 'inherit',
      env: { ...process.env, TZ: 'Australia/Melbourne' },
    });
    if (result.status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main();

module.exports = { needsFullScreenSuite, prTestRuns };
