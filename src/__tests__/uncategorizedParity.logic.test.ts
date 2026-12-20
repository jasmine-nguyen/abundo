// ABU-59 parity: the app's isUncategorized must agree with the server's
// rule_engine.is_unfiled_category (shared/rule_engine.py), which backs the uncategorized count,
// list and Insights slice. Both halves load the SAME committed truth table
// (tests/fixtures/uncategorized_parity.json), so a change to either side's rule reddens. The
// server half is tests/shared/test_uncategorized_parity.py. `require` (not import) sidesteps a
// tsc JSON-path check across the src/ boundary.
import { describe, it, expect } from '@jest/globals';
import { isUncategorized } from '../context';
import type { Category, Transaction } from '../types';

const fixture = require('../../tests/fixtures/uncategorized_parity.json') as {
  categories: { id: string; name: string }[];
  cases: { name: string; transaction: Partial<Transaction>; uncategorized: boolean }[];
};
const byId = new Map(fixture.categories.map((category) => [category.id, category as unknown as Category]));
const category = (id: string | null) => (id == null ? undefined : byId.get(id));

describe('isUncategorized — parity with the server rule (ABU-59)', () => {
  it.each(fixture.cases.map((testCase) => [testCase.name, testCase] as const))('%s', (_name, testCase) => {
    expect(isUncategorized({ category }, testCase.transaction as Transaction)).toBe(testCase.uncategorized);
  });
});
