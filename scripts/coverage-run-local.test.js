/**
 * Tests for scripts/coverage-run-local.sh, the script CI's `tests` job runs: every shard
 * runs even when one fails, the merged table still reaches the run summary, and a shard
 * that leaves no coverage fails the run (the expected report count). `npx` is stubbed on
 * PATH so no real Jest runs; the real merge check does the gating.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.join(__dirname, '..');

// Stub `npx jest ...`: logs its args, writes a fully covered coverage-final.json into
// --coverageDirectory unless this run is $NO_COVERAGE, and exits 1 when it is $FAIL_RUN.
// A run is named `logic` or the shard number (`2/3` → `2`).
const STUB_NPX = `#!/usr/bin/env bash
dir=""; run="logic"
for arg in "$@"; do
  case "$arg" in
    --coverageDirectory=*) dir="\${arg#--coverageDirectory=}" ;;
    --shard=*) run="\${arg#--shard=}"; run="\${run%%/*}" ;;
  esac
done
echo "$run" >> "$CALL_LOG"
if [ "$run" != "$NO_COVERAGE" ]; then
  mkdir -p "$dir"
  printf '{"/src/%s.ts":{"path":"/src/%s.ts","statementMap":{"0":{"start":{"line":1,"column":0},"end":{"line":1,"column":9}}},"s":{"0":1},"fnMap":{},"f":{},"branchMap":{},"b":{}}}' "$run" "$run" > "$dir/coverage-final.json"
fi
[ "$run" = "$FAIL_RUN" ] && exit 1
exit 0
`;

function runScript({ failRun = '', noCoverage = '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'covrun-'));
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), STUB_NPX, { mode: 0o755 });
  const callLog = path.join(tmp, 'calls.log');
  const summary = path.join(tmp, 'summary.md');
  const result = spawnSync('bash', ['scripts/coverage-run-local.sh'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      SHARDS: '3',
      OUT: path.join(tmp, 'out'),
      CALL_LOG: callLog,
      GITHUB_STEP_SUMMARY: summary,
      FAIL_RUN: failRun,
      NO_COVERAGE: noCoverage,
    },
  });
  const calls = fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').trim().split('\n') : [];
  const summaryText = fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '';
  fs.rmSync(tmp, { recursive: true, force: true });
  return { status: result.status, calls, summaryText, output: result.stdout + result.stderr };
}

describe('coverage-run-local.sh (the CI tests job)', () => {
  // [A1] [A2] [A3]
  test.each([
    ['every run passes', {}, 0],
    ['the logic run fails', { failRun: 'logic' }, 1],
    ['a middle screen shard fails', { failRun: '2' }, 1],
    ['a shard exits 0 but writes no coverage', { noCoverage: '3' }, 1],
  ])('%s → runs every shard, writes the summary table, exits %i', (_name, options, expectedStatus) => {
    const { status, calls, summaryText, output } = runScript(options);

    expect(calls).toEqual(['logic', '1', '2', '3']);
    expect(summaryText).toContain('Client coverage (merged across shards)');
    expect(status).toBe(expectedStatus);
    if (options.noCoverage) {
      expect(output).toContain('Expected 4 coverage report(s) but only 3 merged');
    }
  });
});
