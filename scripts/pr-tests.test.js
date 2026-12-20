/**
 * Tests for scripts/pr-tests.js, which picks the Jest runs for a pull request: the full
 * logic project always, then the screen project narrowed to the tests linked to the
 * changed files, or in full when a shared test file changed.
 */

const { prTestRuns } = require('./pr-tests');

const LOGIC_RUN = ['--selectProjects', 'logic', '--maxWorkers=2'];
const FULL_SCREEN_RUN = [
  '--selectProjects',
  'screen',
  '--workerIdleMemoryLimit=512MB',
  '--maxWorkers=2',
];
const LINKED_SCREEN_RUN = [
  ...FULL_SCREEN_RUN,
  '--changedSince=origin/main',
  '--passWithNoTests',
];

describe('prTestRuns', () => {
  test.each([
    ['a single screen change', ['src/screens/Budget.tsx']],
    ['an app change mixed with server and docs changes', ['lambda_api/handler.py', 'docs/notes.md', 'src/hooks/useBudget.ts']],
    ['a look-alike of the shared support folder', ['src/__tests__/supportive.screen.test.tsx']],
  ])('runs every logic test and only the linked screen tests for %s', (_name, changedFiles) => {
    expect(prTestRuns(changedFiles, 'main')).toEqual([LOGIC_RUN, LINKED_SCREEN_RUN]);
  });

  test.each([
    'jest.setup.js',
    'jest.config.js',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'babel.config.js',
    'src/__tests__/support/fakeServer.ts',
    'src/__tests__/support/x/y.tsx',
    '__mocks__/expo-crypto.js',
    '.github/workflows/client-tests.yml',
    'scripts/pr-tests.js',
  ])('runs every logic and screen test when shared test file %s changes', (sharedFile) => {
    const changedFiles = ['src/screens/Budget.tsx', sharedFile];
    expect(prTestRuns(changedFiles, 'main')).toEqual([LOGIC_RUN, FULL_SCREEN_RUN]);
  });

  test('narrows the screen run against the PR base branch', () => {
    const [, screenRun] = prTestRuns(['src/screens/Budget.tsx'], 'release/2.0');
    expect(screenRun).toContain('--changedSince=origin/release/2.0');
  });
});
