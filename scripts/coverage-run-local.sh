#!/usr/bin/env bash
#
# The sharded-coverage flow (WHIT-243). CI's `tests` job runs THIS script, so running it
# locally gives the same pass/fail as CI.
#
# The fast `logic` project runs whole, then the heavy `screen` project runs in N shards one
# after another (why it's sharded: jest.config.js), each measuring coverage into its own
# dir; scripts/coverage-merge-check.js merges them and enforces the floor.
#
# Every shard runs even if an earlier one fails, so one run reports every failing shard
# and still writes the coverage table. Override the shard count or output dir via
# SHARDS / OUT env vars.
set -euo pipefail

SHARDS="${SHARDS:-4}"
OUT="${OUT:-coverage-artifacts}"

rm -rf "$OUT"
mkdir -p "$OUT"

export TZ=Australia/Melbourne
status=0

echo "→ logic project (full, with coverage)"
npx jest --selectProjects logic --coverage --coverageReporters=json \
  --coverageDirectory="$OUT/logic" --maxWorkers=2 || status=1

for shard in $(seq 1 "$SHARDS"); do
  echo "→ screen shard ${shard}/${SHARDS}"
  npx jest --selectProjects screen --shard="${shard}/${SHARDS}" --coverage \
    --coverageReporters=json --coverageDirectory="$OUT/screen-${shard}" \
    --workerIdleMemoryLimit=512MB --maxWorkers=2 || status=1
done

echo "→ merge + enforce the floor (expecting 1 logic + ${SHARDS} screen reports)"
node scripts/coverage-merge-check.js "$OUT" "$((SHARDS + 1))" || status=1

exit "$status"
