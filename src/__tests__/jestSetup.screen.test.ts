// ABU-133 — the shared screen setup (jest.setup.js) silences RN's console warnings. A suite that
// calls jest.restoreAllMocks() must not turn them back on for the tests after it. Both tests are
// the same, so whichever runs second (shuffled order too) proves the first one's restore didn't leak.
import { it, expect, jest } from '@jest/globals';

it.each(['first', 'second'])('%s test: warnings are silenced, then it restores all mocks', () => {
  expect(jest.isMockFunction(console.warn)).toBe(true);
  jest.restoreAllMocks();
});
