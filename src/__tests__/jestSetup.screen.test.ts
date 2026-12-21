// ABU-133 — the shared screen setup (jest.setup.js) silences RN's console warnings. A suite that
// calls jest.restoreAllMocks() must not turn them back on for the tests after it.
import { it, expect, jest } from '@jest/globals';

it('a test can restore all mocks', () => {
  jest.restoreAllMocks();
});

it('the next test still has console warnings silenced', () => {
  expect(jest.isMockFunction(console.warn)).toBe(true);
});
