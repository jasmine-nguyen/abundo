// WHIT-363 / WHIT-212 — pull-to-refresh LIVE balances, adversarial gaps the implementer's tests miss.
// Renders the REAL Accounts screen (its own bottom-bar tab now) on a real QueryClient (mirrors the
// WHIT-190a screen describe in transactionsScreenData.screen.test.tsx). The account cards render on
// mount — no segment to press. The existing suite proves the HOOK seeds -250 and that a failed pull
// "keeps last-good"/toasts at the LIST level; these prove it on the RENDERED Accounts CARD (the dollar
// figure the user sees), that a success toasts "Balances up to date", that the LIST still refreshes when the live
// call fails (allSettled), that a second pull after a FAILED first is not latched, and that an
// in-flight stored GET can't clobber the freshly-seeded live value.
// Real ../api over the fake server; ../auth + expo-router mocked; ../context PARTIALLY mocked.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { pullControl } from './support/pull';
import { render, screen, act, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { makeClient } from './support/queryClient';
import { installFakeServer, seedFeedPage } from './support/fakeServer';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
import { resetAuth } from './support/authMock';

const mockShowToast = jest.fn<(m: string) => void>();

const mockCategories = [{ ...GROCERIES_RECORD, color: '#7FD49B' }];
jest.mock('../context', () => require('./support/contextMock').realContextWith(() => ({ retryLoad: jest.fn(), openMultiPicker: jest.fn(), showToast: mockShowToast, category: (id: string | null) => mockCategories.find((c) => c.id === id) })));

jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import Accounts from '../../app/(tabs)/accounts';
import { GROCERIES_RECORD } from './support/categories';

const server = installFakeServer();
const BALANCES = '/accounts/balances';
const REFRESH = '/accounts/balances/refresh';
const LIVE = [{ account_id: 'a1', amount: -250 }];

const TXNS = [{
  transaction_id: 't1', date: '2026-07-01', authorized_date: '2026-07-01',
  description: 'WOOLWORTHS', merchant_name: 'Woolworths', amount: -42, account_id: 'a1',
  account_name: 'ANZ', category: 'groceries', status: 'posted', type: 'purchase', counts_to_budget: true,
}];

function renderScreen(client = makeClient()) {
  return render(React.createElement(QueryClientProvider, { client }, React.createElement(Accounts)));
}
const pull = async () => { await act(async () => { pullControl().props.onRefresh(); }); };

describe('pull-to-refresh LIVE balances on the rendered screen (WHIT-363 / WHIT-212 gaps)', () => {
  beforeEach(() => {
    resetAuth();
    seedFeedPage(server, '/transactions/feed', TXNS);
    server.seed('/categories', mockCategories);
    server.seed(BALANCES, [{ account_id: 'a1', amount: -100 }]);
    mockShowToast.mockReset();
  });

  // [G1] A SUCCESSFUL live pull moves the number the user sees on the Accounts card from the stored
  // -$100.00 to the freshly-fetched -$250.00 — the seeded cache actually reaches the render, not just
  // the hook. Fail-on-revert: drop `setQueryData(accountBalancesKey, fresh)` in refreshLiveBalances
  // and the card stays -$100.00 → the -$250.00 findBy never resolves → RED.
  it('[G1] a successful live pull updates the rendered Accounts card old→new', async () => {
    server.once('POST', REFRESH, { body: LIVE });
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();    // card loaded, stored balance shown

    await pull();
    expect(await screen.findByText('$250.00')).toBeTruthy();    // card now shows the live number
    expect(screen.queryByText('$100.00')).toBeNull();           // old number gone
  });

  // [G2] A SUCCESSFUL live pull confirms itself with the "Balances up to date" toast. The pull often
  // returns the same number (the balance didn't move, or the server's 60s throttle returned the stored
  // values), so this toast is the only signal it actually ran. The FAILURE toast ("Showing last saved")
  // stays a separate affordance and must NOT fire on success.
  // Fail-on-revert: drop the successMessage arg on the Accounts screen (or the `.then` toast in the
  // hook) → no toast fires on success → RED.
  it('[G2] a successful live pull toasts "Balances up to date"', async () => {
    server.once('POST', REFRESH, { body: LIVE });
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();
    await pull();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Balances up to date'));
    expect(mockShowToast).not.toHaveBeenCalledWith('Could not refresh balances. Showing last saved.');
  });

  // [A7] ABU-106: a pull on Accounts asks the bank for new transactions; when the server says the
  // sync is still running, the gentle "still syncing" toast shows instead of "Balances up to date".
  it('[A7] an Accounts pull whose bank sync is still running shows only the still-syncing toast', async () => {
    server.once('POST', '/transactions/sync', { body: { status: 'syncing' } });
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();
    await pull();
    await waitFor(() => expect(pullControl().props.refreshing).toBe(false));
    expect(server.sent('POST', '/transactions/sync')).toHaveLength(1);
    expect(mockShowToast.mock.calls).toEqual([['Still syncing with your bank. Pull again in a couple of minutes.']]);
  });

  // [G3] OFFLINE / failed live pull: the card must keep the EXACT prior number (-$100.00), never blank
  // to the pending "—" or change — and it toasts. Locks the WHIT-212 "never blank the cards" promise at
  // the pixel the user reads, past "isError is false". Fail-on-revert: swallow the throw and
  // setQueryData(accountBalancesKey, undefined/[]) on failure → the card blanks to "—" → RED.
  it('[G3] an offline live pull keeps the exact prior card number and toasts', async () => {
    server.once('POST', REFRESH, 'dropped');
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();

    await pull();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Could not refresh balances. Showing last saved.'));
    expect(screen.getByText('$100.00')).toBeTruthy();           // unchanged, not blanked
    expect(screen.queryByText('—')).toBeNull();                  // never fell back to the pending dash
  });

  // [G4] The pull refreshes the transaction LIST even when the live balance call REJECTS — the two are
  // independent (Promise.allSettled, and refetchList is invoked regardless of the balance outcome).
  // Fail-on-revert: gate refetchList behind the balance success → the feed is not re-fetched on a
  // failed pull → the call-count assertion reddens.
  it('[G4] the list still refetches when the live balance call fails', async () => {
    server.fail(REFRESH, 502);
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();
    const feedCallsBefore = server.sentUnder('GET', '/transactions/feed').length;

    await pull();
    await waitFor(() => expect(server.sent('POST', REFRESH)).toHaveLength(1)); // live call fired & failed
    await waitFor(() => expect(server.sentUnder('GET', '/transactions/feed').length).toBeGreaterThan(feedCallsBefore));
  });

  // [G5] A second pull after a FAILED first still fires the live call AND raises/clears the spinner —
  // the `pulling` flag is not latched by the first failure. Fail-on-revert: drop the `.finally` clear
  // → the 2nd pull's spinner never comes up / never clears → the mid-pull `true` or final `false` reddens.
  it('[G5] a second pull after a FAILED first re-fires the live call and clears the spinner', async () => {
    await renderScreen();
    expect(await screen.findByText('$100.00')).toBeTruthy();

    // First pull: live call rejects.
    const live1 = server.hold(REFRESH);
    await act(async () => { pullControl().props.onRefresh(); });
    expect(pullControl().props.refreshing).toBe(true);                    // spinner up mid-pull
    await act(async () => { live1.fail('POST'); });
    await waitFor(() => expect(pullControl().props.refreshing).toBe(false)); // cleared despite the failure
    expect(mockShowToast).toHaveBeenCalledTimes(1);

    // Second pull: not latched — spins again, applies its fresh number, clears again.
    const live2 = server.hold(REFRESH);
    server.once('POST', REFRESH, { body: LIVE });
    await act(async () => { pullControl().props.onRefresh(); });
    expect(pullControl().props.refreshing).toBe(true);                    // proves the flag reset
    await act(async () => { live2.release(); });
    expect(await screen.findByText('$250.00')).toBeTruthy();    // 2nd pull's live number reached the card
    await waitFor(() => expect(pullControl().props.refreshing).toBe(false));
    expect(server.sent('POST', REFRESH)).toHaveLength(2);
  });

  // [G6] The in-flight stored GET race: a pull whose live POST resolves BEFORE the still-pending
  // initial stored GET must NOT be clobbered when that GET lands late. refreshLiveBalances cancels the
  // in-flight balances query before seeding, so the late -100 is discarded and the card stays -$250.00.
  // Fail-on-revert: remove `await queryClient.cancelQueries({ queryKey: accountBalancesKey })` and the
  // late stored GET can overwrite the seed → the card reverts to -$100.00 → RED (timing-dependent, but
  // reliably reproduces under the sharded coverage run).
  it('[G6] a late-resolving stored GET does NOT clobber the freshly-pulled live value', async () => {
    // Hold the INITIAL stored balances GET open so it's still in flight when the user pulls.
    const storedGet = server.hold(BALANCES);
    // The live pull resolves immediately with the fresh number (queued: the refresh route would
    // otherwise echo the stored -100).
    server.once('POST', REFRESH, { body: LIVE });

    await renderScreen();
    // Card up (feed resolved); balances GET still pending → the "Updating…" placeholder.
    expect(await screen.findByText('Updating…')).toBeTruthy();

    await pull();                                                  // live POST seeds -250, cancels the GET
    expect(await screen.findByText('$250.00')).toBeTruthy();

    // The stale stored GET finally lands with the OLD number — it must be ignored (query was cancelled).
    // Flush with a real macrotask so react-query fully commits the resolved fetch if it were going to.
    await act(async () => { storedGet.release(); await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByText('$250.00')).toBeTruthy();            // still the live value, not clobbered
    expect(screen.queryByText('$100.00')).toBeNull();
  });
});
