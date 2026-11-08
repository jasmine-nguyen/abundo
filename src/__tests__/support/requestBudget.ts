// For the long-running endpoints that get a 30s budget instead of the 15s default: fetch stubs that
// hang (on the body read, or on the request itself) and the check that the call outlives 15s but
// gives up by 30s. Needs jest fake timers.
import { expect, jest } from '@jest/globals';
import { stubFetch } from './fetchStub';

/** Headers arrive; the body never settles. */
export function hangingBodyFetch() {
  return stubFetch(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }));
}

/** The request hangs until request()'s own timer aborts it. */
export function hangingRequestFetch() {
  return stubFetch((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
    }));
}

/** Still pending past the 15s default, rejected (with `error`, when given) by 30s. */
export async function expectThirtySecondBudget(pending: Promise<unknown>, error?: string) {
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });

  await jest.advanceTimersByTimeAsync(0);        // flush the awaited auth token + the header-resolve
  await jest.advanceTimersByTimeAsync(15_000);   // past the DEFAULT budget...
  expect(settled).toBe(false);                   // ...still waiting on the 30s budget

  const rejects = error === undefined ? expect(pending).rejects.toThrow() : expect(pending).rejects.toThrow(error);
  await jest.advanceTimersByTimeAsync(15_000);   // now past 30s total → the timeout fires
  await rejects;
}
