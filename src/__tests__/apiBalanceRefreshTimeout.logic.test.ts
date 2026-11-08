// The on-demand balance refresh calls the bank live and legitimately runs longer than the 15s
// read budget, so refreshAccountBalances passes BALANCE_REFRESH_TIMEOUT_MS (30s) to BOTH request()'s timed fetch
// (the request abort) and its timed body read. The 15s default would falsely abort a
// mostly-successful live call. These lock both budgets, each fail-on-revert if the arg is dropped.
// fetch + auth mocked; fake timers advance the clock.
import { describe, it, jest, beforeEach, afterEach } from '@jest/globals';
import { expectThirtySecondBudget, hangingBodyFetch, hangingRequestFetch } from './support/requestBudget';
import { refreshAccountBalances } from '../api';

jest.mock('../auth', () => require('./support/authMock').authTokenSpyModule('test-token'));

describe('refreshAccountBalances 30s budget', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  // BODY read budget. Fail-on-revert: drop BALANCE_REFRESH_TIMEOUT_MS from its request and the
  // body falls back to the 15s default, so the "still pending at 15s" assertion reddens.
  it('gives the body read the 30s budget, not the 15s default', async () => {
    hangingBodyFetch();
    await expectThirtySecondBudget(refreshAccountBalances(), 'body read timed out');
  }, 3000);

  // REQUEST (headers) budget. request() aborts its own AbortController at timeoutMs. Fail-on-revert:
  // drop the arg from request()'s timed fetch and the request aborts at 15s, so "still pending at 15s" reddens.
  it('gives the request the 30s budget before aborting, not the 15s default', async () => {
    hangingRequestFetch();
    await expectThirtySecondBudget(refreshAccountBalances());
  }, 3000);
});
