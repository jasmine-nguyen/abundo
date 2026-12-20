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

// The CLI end to end: a throwaway git repo gives a real `origin/<base>...HEAD` compare, and
// `npx` is stubbed on PATH to log each Jest run (with its TZ) and fail the project in $FAIL_PROJECT.
describe('pr-tests.js CLI', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { execFileSync, spawnSync } = require('child_process');

  const SCRIPT = path.join(__dirname, 'pr-tests.js');
  const STUB_NPX = `#!/usr/bin/env bash
echo "TZ=$TZ $*" >> "$CALL_LOG"
case " $* " in *" $FAIL_PROJECT "*) exit 1 ;; esac
exit 0
`;

  function runCli({ changedFiles, baseRef = 'main', failProject = 'none' }) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prtests-'));
    const repo = path.join(tmp, 'repo');
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(repo);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npx'), STUB_NPX, { mode: 0o755 });
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    const commitFiles = (files, message) => {
      for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
        fs.writeFileSync(path.join(repo, file), message);
      }
      git('add', '-A');
      git('-c', 'user.name=qa', '-c', 'user.email=qa@example.com', 'commit', '-qm', message);
    };
    git('init', '-q');
    commitFiles(['README.md'], 'base');
    git('update-ref', `refs/remotes/origin/${baseRef || 'main'}`, 'HEAD');
    commitFiles(changedFiles, 'change');

    const callLog = path.join(tmp, 'calls.log');
    const summary = path.join(tmp, 'summary.md');
    const env = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      CALL_LOG: callLog,
      GITHUB_STEP_SUMMARY: summary,
      FAIL_PROJECT: failProject,
      TZ: 'UTC',
      BASE_REF: baseRef,
    };
    const result = spawnSync('node', [SCRIPT], { cwd: repo, encoding: 'utf8', env });
    const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    const calls = read(callLog).trim().split('\n').filter(Boolean);
    const summaryText = read(summary);
    fs.rmSync(tmp, { recursive: true, force: true });
    return { status: result.status, calls, summaryText, output: result.stdout + result.stderr };
  }

  // [A1] [A2] [A3]
  test.each([
    ['an app-only PR, every run passes', ['src/screens/Budget.tsx'], 'none', 0, true],
    ['a shared test file PR, every run passes', ['jest.setup.js'], 'none', 0, false],
    ['the logic run fails', ['src/screens/Budget.tsx'], 'logic', 1, true],
    ['the screen run fails', ['jest.setup.js'], 'screen', 1, false],
  ])('%s → runs logic then screen in Melbourne time, exits %i', (_name, changedFiles, failProject, expectedStatus, narrowed) => {
    const { status, calls, summaryText } = runCli({ changedFiles, failProject });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe('TZ=Australia/Melbourne jest --selectProjects logic --maxWorkers=2');
    expect(calls[1]).toMatch(/^TZ=Australia\/Melbourne jest --selectProjects screen /);
    expect(calls[1].includes('--changedSince=origin/main')).toBe(narrowed);
    expect(summaryText).toContain(narrowed ? 'only those linked' : 'full suite');
    expect(status).toBe(expectedStatus);
  });

  // [A4]
  test('compares against the PR base branch the workflow passes in', () => {
    const { status, calls } = runCli({ changedFiles: ['src/screens/Budget.tsx'], baseRef: 'release/2.0' });

    expect(status).toBe(0);
    expect(calls[1]).toContain('--changedSince=origin/release/2.0');
  });

  // [A5]
  test('a missing BASE_REF fails the step without running any tests', () => {
    const { status, calls, output } = runCli({ changedFiles: ['src/screens/Budget.tsx'], baseRef: '' });

    expect(status).toBe(1);
    expect(calls).toEqual([]);
    expect(output).toContain('BASE_REF');
  });
});
