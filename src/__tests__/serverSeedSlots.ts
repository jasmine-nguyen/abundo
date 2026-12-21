// WHIT-415 / WHIT-406 — the ONE place a Jest run learns what the server actually seeds.
//
// Why this file exists: the chart palette is resolved from a `colorSlot` the SERVER hands out
// (shared/repository_category.py SEED_CATEGORIES), but every client test so far mirrored that
// table by HAND. Nothing tied the two together, so when WHIT-415 moved coffee 4->9 and utilities
// 10->2, the client suites stayed green against stale copies. Jest's `logic` project runs on a
// plain node env, so it can just READ the .py — no mirror, no drift.
//
// Deliberately NOT named *.logic.test.ts: jest.config.js testMatch only collects test files, so
// this is a fixture (same role as factory.ts), importable from both projects.
import fs from 'fs';
import path from 'path';

const SEED_SOURCE = path.resolve(__dirname, '../../shared/repository_category.py');

/** The raw text of the server module, so a test can assert on it directly if it needs to. */
const SEED_SOURCE_TEXT = fs.readFileSync(SEED_SOURCE, 'utf8');

function seedBlock(src: string): string {
  const start = src.indexOf('SEED_CATEGORIES = {');
  if (start === -1) throw new Error(`SEED_CATEGORIES not found in ${SEED_SOURCE}`);
  const end = src.indexOf('\n}', start);
  if (end === -1) throw new Error(`SEED_CATEGORIES block never closes in ${SEED_SOURCE}`);
  return src.slice(start, end);
}

/**
 * {category id -> one field's raw value}, parsed out of the Python seed rows.
 * Throws rather than returning a partial map: a silently-empty result would make every
 * assertion built on it vacuous, which is the exact failure mode this file exists to stop.
 */
function scanSeedRows(field: string, valuePattern: string): Record<string, string> {
  const values: Record<string, string> = {};
  const row = new RegExp(String.raw`^\s*"([a-z]+)":\s*\{[^}]*"${field}":\s*${valuePattern}`, 'gm');
  for (const [, id, value] of seedBlock(SEED_SOURCE_TEXT).matchAll(row)) {
    values[id] = value;
  }
  if (Object.keys(values).length === 0) {
    throw new Error(`parsed 0 seed ${field} values from ${SEED_SOURCE} — the seed format changed`);
  }
  return values;
}

/** {category id -> the colorSlot the server seeds it with}. */
export function readServerSeedSlots(): Record<string, number> {
  const slots = scanSeedRows('colorSlot', String.raw`(-?\d+)\s*\}`);
  return Object.fromEntries(Object.entries(slots).map(([id, slot]) => [id, Number(slot)]));
}

/** {category id -> the icon key the server seeds it with}. */
export function readServerSeedIcons(): Record<string, string> {
  return scanSeedRows('icon', '"([^"]*)"');
}
