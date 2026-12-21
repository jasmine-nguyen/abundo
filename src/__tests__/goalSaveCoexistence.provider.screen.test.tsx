// WHIT-197 GAP (cross-composite read-your-write) — the loanFactsWrite.provider suite asserts
// saveLoanFacts touches the cache via getQueryData, but NOT that a MOUNTED Goal composite
// observer reflects it. Here the real useGoalScreenData observes the singleton queryClient
// (the same client saveLoanFacts writes into) while the real AppProvider drives saveLoanFacts.
// What this LOCKS: the optimistic setQueryData(['loanFacts'], next) propagates the saved
// facts to the mounted composite observer BEFORE the server answers. The loan facts path is held,
// so neither the save nor a refetch can deliver FACTS — reverting that setQueryData leaves the
// observer on EMPTY → red.
import { it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { renderHook, act, waitFor } from '@testing-library/react-native';
import { useAppContext } from '../context';
import { useGoalScreenData } from '../queries';
import { queryClient } from '../queryClient';
import { installFakeServer } from './support/fakeServer';
import { queriesAppWrapper as wrapper } from './support/renderWithApp';

jest.mock('../auth', () => require('./support/authMock').authMockModule());

const server = installFakeServer();

const EMPTY = { original: null, homeValue: null, lvr: null, ratePct: null, baseRepay: null, extra: null };
const FACTS = { original: 500000, homeValue: 770000, lvr: 0.8, ratePct: 5.74, baseRepay: 1240, extra: 200 };

// Every read the Goal screen makes answers the fake server's defaults: loan facts start unset.
beforeEach(() => { queryClient.clear(); });
afterEach(() => { queryClient.clear(); });

it('a saveLoanFacts propagates to a mounted Goal composite observer (read-your-write)', async () => {
  const { result } = await renderHook(() => ({ ctx: useAppContext(), goal: useGoalScreenData() }), { wrapper });

  // Composite starts on the unset facts (equity unknowable).
  await waitFor(() => expect(result.current.goal.loanFacts).toEqual(EMPTY));

  // Hold the loan facts path: the save and any refetch wait, so only the optimistic write can
  // show the saved facts.
  const held = server.hold('/loanfacts');
  let saved!: Promise<boolean>;
  await act(async () => { saved = result.current.ctx.saveLoanFacts(FACTS); });

  // The mounted Goal composite sees the saved facts without a manual reload.
  await waitFor(() => expect(result.current.goal.loanFacts).toEqual(FACTS));
  expect(result.current.goal.loanFacts.homeValue).toBe(770000); // equity inputs now consistent

  held.release();
  await act(async () => { expect(await saved).toBe(true); });
  expect(server.sent('PUT', '/loanfacts').map((request) => request.body)).toEqual([FACTS]);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(result.current.goal.loanFacts).toEqual(FACTS);
});
