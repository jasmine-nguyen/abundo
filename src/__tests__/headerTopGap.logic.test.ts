// Every header's top gap is the one shared HEADER_TOP_GAP, so tab and detail headers line up
// (side by side on the unfolded Duo). Fails if a screen brings back its own `insets.top + 6`.
import { it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';

const ROOTS = ['../../src', '../../app'].map((dir) => path.join(__dirname, dir));

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : tsxFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

it('no screen hard-codes its own header top gap', () => {
  const offenders = ROOTS.flatMap(tsxFiles)
    .filter((file) => /insets\.top\s*\+\s*6\b/.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(path.join(__dirname, '../..'), file));
  expect(offenders).toEqual([]);
});
