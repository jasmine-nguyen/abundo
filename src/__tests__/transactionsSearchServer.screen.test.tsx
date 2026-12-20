// WHIT-576 — the Transactions search box searches ALL history on the server, not just the loaded
// feed pages. The bug: "steven" showed "No matches" while "Load More" was still on screen, because
// the match sat deeper in history than the 30 loaded rows. The screen and its data code are real,
// over the pretend server (WHIT-686): each test seeds the feed and the search answer, and checks
// the search requests the screen sends. Fake timers drive the typing pause.
import { it, expect, jest, beforeEach, afterEach, describe } from '@jest/globals';
import React from 'react';
import { pullControl, reachListEnd } from './support/pull';
import { screen, fireEvent, act, waitFor } from '@testing-library/react-native';

jest.mock('../context', () =>
  require('./support/contextMock').realContextWith(() => ({ openPicker: jest.fn(), openMultiPicker: jest.fn(), showToast: jest.fn() })),
);
jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import Transactions from '../../app/(tabs)/transactions';
import { resetAuth } from './support/authMock';
import { installFakeServer, seedFeedPage } from './support/fakeServer';
import { GROCERIES_TOP } from './support/categories';
import { refreshAfter } from '../transactionCache';
import { useTestQueryClient, renderWithQueries, refreshInAct } from './support/renderWithQueries';

const server = installFakeServer();
useTestQueryClient();

const FEED = '/transactions/feed';
const SEARCH = '/transactions/search';

const row = (id: string, merchant: string, amount: number, date = '2026-07-01', category: string | null = null) => ({
  transaction_id: id, date, authorized_date: date, description: merchant.toUpperCase(),
  merchant_name: merchant, amount, account_id: 'a1', account_name: 'ANZ', category,
  status: 'posted', type: 'PAYMENT', counts_to_budget: true,
});
const COLES = row('coles', 'Coles', -12.5);
const STEVEN_LOADED = row('steven-new', 'Steven Nguyen', -11);
const STEVEN_DEEP = row('steven-old', 'Steven Nguyen', -77, '2024-02-03');

const seedSearch = (transactions: unknown[], truncated = false) => server.seed(SEARCH, { transactions, truncated });
const searches = () => server.sentUnder('GET', SEARCH).map((request) => request.path);
const olderFeedReads = () => server.sentUnder('GET', `${FEED}?cursor=`).length;

const type = (query: string) => fireEvent.changeText(screen.getByPlaceholderText('Search transactions'), query);
const pauseTyping = () => act(async () => { jest.advanceTimersByTime(300); });

// Under fake timers the first reads can still be settling when renderWithQueries returns.
async function draw() {
  await renderWithQueries(<Transactions />);
  await waitFor(() => expect(screen.queryByTestId('transactions-loading')).toBeNull());
}

beforeEach(() => {
  jest.useFakeTimers();
  resetAuth();
  seedFeedPage(server, FEED, [COLES, STEVEN_LOADED], 'c1');
});
afterEach(() => { jest.useRealTimers(); });

describe('asking the server', () => {
  it('asks once, after typing pauses — not on every keystroke', async () => {
    await draw();
    await type('s');
    await type('st');
    await type('steven');
    await act(async () => { jest.advanceTimersByTime(299); });
    expect(searches()).toEqual([]);
    await pauseTyping();
    await waitFor(() => expect(searches()).toEqual(['/transactions/search?tab=all&q=steven']));
  });
});

describe('what the list shows', () => {
  it('shows a deep-history match the loaded pages never held (the "steven" bug)', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    seedSearch([STEVEN_DEEP]);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByText('−\u2060$77.00')).toBeTruthy();
    expect(screen.queryByTestId('transactions-no-results')).toBeNull();
  });

  it('narrows instantly from the loaded rows before the server answers', async () => {
    await draw();
    await type('steven');
    expect(screen.getByText('−\u2060$11.00')).toBeTruthy();
    expect(screen.queryByText('−\u2060$12.50')).toBeNull();
    expect(screen.getByTestId('transactions-searching')).toBeTruthy();
  });

  it('keeps filtering the answer by the live text while the next answer is on its way', async () => {
    seedFeedPage(server, FEED, []);
    seedSearch([STEVEN_DEEP, row('stephanie', 'Stephanie', -5)]);
    await draw();
    await type('ste');
    await pauseTyping();
    expect(await screen.findByText('−\u2060$5.00')).toBeTruthy();
    await type('steven');
    expect(screen.queryByText('−\u2060$5.00')).toBeNull();
    expect(screen.getByText('−\u2060$77.00')).toBeTruthy();
  });

  it('never shows "No matches" while the server is still searching', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    await draw();
    const held = server.hold(SEARCH);
    await type('steven');
    await pauseTyping();
    await waitFor(() => expect(searches()).toHaveLength(1));
    expect(screen.queryByTestId('transactions-no-results')).toBeNull();
    expect(screen.getByTestId('transactions-searching')).toBeTruthy();

    held.release(); // the server answers: nothing matches
    expect(await screen.findByTestId('transactions-no-results')).toBeTruthy();
  });

  it('loads no older feed page during a search — the server already looked through all history', async () => {
    seedSearch([STEVEN_DEEP]);
    await draw();
    await type('steven');
    await reachListEnd();
    expect(olderFeedReads()).toBe(0);
  });

  it('says when the result cap cut off older matches', async () => {
    seedFeedPage(server, FEED, []);
    seedSearch([STEVEN_DEEP], true);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-truncated')).toBeTruthy();
  });
});

describe('match summary', () => {
  it('shows the count and total once answered — hidden while pending, the server\'s exact figures when cut off', async () => {
    const refund = row('steven-refund', 'Steven Nguyen', 2.5, '2026-06-01');
    server.seed(SEARCH, { transactions: [STEVEN_LOADED, refund, STEVEN_DEEP], truncated: false, matchCount: 3, matchTotal: -85.5 });
    await draw();

    await type('steven');
    expect(screen.getByText('−\u2060$11.00')).toBeTruthy();
    expect(screen.queryByTestId('transactions-search-summary')).toBeNull();

    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-summary')).toHaveTextContent('3 matches · −⁠$85.50');

    server.seed(SEARCH, { transactions: [STEVEN_DEEP], truncated: true, matchCount: 340, matchTotal: -18302 });
    await type('steve');
    expect(screen.queryByTestId('transactions-search-summary')).toBeNull();
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-truncated')).toBeTruthy();
    expect(screen.getByTestId('transactions-search-summary')).toHaveTextContent('340 matches · −⁠$18,302');
  });

  it('follows the rows shown: a net credit on All, only the unfiled match on Uncategorized, gone with an empty box', async () => {
    const pay = { ...row('steven-pay', 'Steven Nguyen', 100, '2026-06-01'), category: 'income' };
    seedSearch([pay, STEVEN_DEEP]);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-summary')).toHaveTextContent('2 matches · +$23');

    await fireEvent.press(screen.getByTestId('tab-uncategorized'));
    await waitFor(() => expect(screen.getByTestId('transactions-search-summary')).toHaveTextContent('1 match · −⁠$77'));

    await fireEvent.press(screen.getByLabelText('Clear search'));
    expect(screen.queryByTestId('transactions-search-summary')).toBeNull();
  });

  it('a delete while cut off re-asks the server, hiding the old figures until the new ones land', async () => {
    server.seed(SEARCH, { transactions: [STEVEN_DEEP], truncated: true, matchCount: 340, matchTotal: -18302 });
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-summary')).toHaveTextContent('340 matches · −⁠$18,302');

    server.seed(SEARCH, { transactions: [STEVEN_DEEP], truncated: true, matchCount: 339, matchTotal: -18290 });
    const held = server.hold(SEARCH);
    await refreshInAct(() => refreshAfter('transactionDeleted'));
    expect(screen.queryByTestId('transactions-search-summary')).toBeNull();

    await act(async () => { held.release(); });
    expect(await screen.findByTestId('transactions-search-summary')).toHaveTextContent('339 matches · −⁠$18,290');
  });

  // [A7] a net-zero list reads "$0" (no "+"); [A9] a cut-off reply from a server without the
  // figures hides the line rather than showing "0 matches".
  it.each([
    ['nets to zero', { transactions: [STEVEN_DEEP, row('steven-back', 'Steven Nguyen', 77)], truncated: false }, '2 matches · $0'],
    ['cut off, no figures', { transactions: [STEVEN_DEEP], truncated: true }, null],
  ])('%s', async (_name, answer, expected) => {
    server.seed(SEARCH, answer);
    await draw();
    await type('steven');
    await pauseTyping();
    await waitFor(() => expect(screen.getByText('−\u2060$77.00')).toBeTruthy());
    if (expected === null) {
      expect(await screen.findByTestId('transactions-search-truncated')).toBeTruthy();
      expect(screen.queryByTestId('transactions-search-summary')).toBeNull();
      return;
    }
    expect(await screen.findByTestId('transactions-search-summary')).toHaveTextContent(expected);
  });
});

describe('when the server search fails', () => {
  it('says so with a Retry — never "No matches", even when nothing loaded matches', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    server.fail(SEARCH, 500);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-error')).toBeTruthy();
    expect(screen.queryByTestId('transactions-no-results')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Retry searching your full history'));
    await waitFor(() => expect(searches()).toEqual([
      '/transactions/search?tab=all&q=steven',
      '/transactions/search?tab=all&q=steven',
    ]));
  });

  it('keeps showing the loaded matches', async () => {
    server.fail(SEARCH, 500);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-error')).toBeTruthy();
    expect(screen.getByText('−\u2060$11.00')).toBeTruthy();
    expect(screen.queryByTestId('transactions-search-summary')).toBeNull();
  });

  it('an earlier query\'s failure does not show while the next query waits to be sent', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    server.fail(SEARCH, 500);
    await draw();
    await type('stev');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-error')).toBeTruthy();
    await type('steven');
    expect(screen.queryByTestId('transactions-search-error')).toBeNull();
    expect(screen.getByTestId('transactions-searching')).toBeTruthy();
  });
});

describe('search transitions', () => {
  beforeEach(() => server.seed('/categories', [GROCERIES_TOP]));

  const refreshControl = () => pullControl();

  it('[A1] the previous query\'s answer never produces "No matches" for newer live text', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    seedSearch([STEVEN_DEEP]);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByText('−\u2060$77.00')).toBeTruthy();

    await type('stevenx'); // the screen still holds the "steven" answer until typing pauses
    expect(screen.queryByTestId('transactions-no-results')).toBeNull();
    expect(screen.getByTestId('transactions-searching')).toBeTruthy();
  });

  it('[A2] clearing the box restores the feed immediately, before the debounce settles', async () => {
    seedFeedPage(server, FEED, [COLES], 'c1');
    seedSearch([STEVEN_DEEP], true);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByTestId('transactions-search-truncated')).toBeTruthy();
    await reachListEnd();
    expect(olderFeedReads()).toBe(0);

    await fireEvent.press(screen.getByLabelText('Clear search'));
    expect(screen.getByText('−\u2060$12.50')).toBeTruthy();
    expect(screen.queryByText('−\u2060$77.00')).toBeNull();
    server.once('GET', FEED, { body: { transactions: [], nextCursor: null } });
    await reachListEnd();
    await waitFor(() => expect(olderFeedReads()).toBe(1));
    expect(screen.queryByTestId('transactions-searching')).toBeNull();
    expect(screen.queryByTestId('transactions-search-truncated')).toBeNull();

    await pauseTyping();
    expect(searches()).toEqual(['/transactions/search?tab=all&q=steven']); // clearing asks nothing new
  });

  it('[A3] Uncategorized tab: a re-filed search result drops out, an unfiled one stays', async () => {
    const filed = row('steven-filed', 'Steven Nguyen', -33, '2024-01-01', 'groceries');
    seedFeedPage(server, '/transactions/uncategorized/feed', [], 'c1');
    server.seed('/transactions/uncategorized/count', { count: 2 });
    seedSearch([STEVEN_DEEP, filed]);
    await draw();
    await fireEvent.press(screen.getByTestId('tab-uncategorized'));
    await type('steven');
    await pauseTyping();
    expect(await screen.findByText('−\u2060$77.00')).toBeTruthy();
    expect(searches()).toEqual(['/transactions/search?tab=uncategorized&q=steven']);
    expect(screen.queryByText('−\u2060$33.00')).toBeNull();
  });

  it('[A4] pull-to-refresh spins when only the search result has rows', async () => {
    seedFeedPage(server, FEED, []);
    seedSearch([STEVEN_DEEP]);
    await draw();
    await type('steven');
    await pauseTyping();
    expect(await screen.findByText('−\u2060$77.00')).toBeTruthy();

    const held = server.hold('/accounts/balances/refresh'); // the pull stays in flight
    await act(async () => { refreshControl().props.onRefresh(); });
    await waitFor(() => expect(searches()).toHaveLength(2)); // the pull re-asks the search
    expect(refreshControl().props.refreshing).toBe(true);

    held.release();
    await waitFor(() => expect(refreshControl().props.refreshing).toBe(false));
  });

  // The card's original bug as an invariant. A "$"-only query (the first key of "$42") never asks the
  // server, so it must behave like an empty box — not claim "No matches" above Load More.
  it('[A5] "$" on the Uncategorized tab never claims "No matches" while older history is still loading', async () => {
    server.seed('/transactions/uncategorized/count', { count: 4 }); // unfiled charges exist deeper in history
    seedFeedPage(server, '/transactions/uncategorized/feed', [row('filed', 'Coles', -12.5, '2026-07-01', 'groceries')], 'c1');
    await draw();
    await fireEvent.press(screen.getByTestId('tab-uncategorized'));
    expect(await screen.findByTestId('transactions-uncategorized-more')).toBeTruthy();
    await type('$');
    await pauseTyping();
    expect(searches()).toEqual([]);
    expect(screen.queryByTestId('transactions-no-results')).toBeNull();
    expect(screen.getByTestId('transactions-uncategorized-more')).toBeTruthy();
    server.once('GET', '/transactions/uncategorized/feed', { body: { transactions: [], nextCursor: null } });
    await reachListEnd();
    await waitFor(() => expect(server.sentUnder('GET', '/transactions/uncategorized/feed?cursor=')).toHaveLength(1));
  });
});

// ABU-139: the Account and Date chips ask the server over all of history, even with an empty box.
describe('account and date filters', () => {
  const UP_LOADED = { ...row('up-new', 'Kmart', -9), account_id: 'up-spending', account_name: 'Up Spending' };
  const UP_DEEP = { ...row('up-old', 'Kmart', -66, '2024-02-03'), account_id: 'up-spending', account_name: 'Up Spending' };
  const pick = async (chip: string, option: string) => {
    await fireEvent.press(screen.getAllByText(chip)[0]);
    await fireEvent.press(screen.getAllByText(option).at(-1)!);
  };

  // [A2] [A3]
  it('an account alone asks the server, lists only that account, and stays set on the other tab', async () => {
    seedFeedPage(server, FEED, [COLES, UP_LOADED], 'c1');
    seedFeedPage(server, '/transactions/uncategorized/feed', [COLES], 'u1');
    seedSearch([UP_LOADED, UP_DEEP]);
    await draw();
    await pick('All accounts', 'Up Spending');
    await waitFor(() => expect(searches()).toEqual(['/transactions/search?tab=all&q=&account=up-spending']));
    expect(await screen.findByText('−⁠$66.00')).toBeTruthy();
    expect(screen.queryByText('−⁠$12.50')).toBeNull();
    await reachListEnd();
    expect(olderFeedReads()).toBe(0); // the server already searched all history

    await fireEvent.press(screen.getByTestId('tab-uncategorized'));
    await waitFor(() => expect(searches()).toContain('/transactions/search?tab=uncategorized&q=&account=up-spending'));
  });

  // [A4]
  it('"Last 30 days" filters the loaded rows at once and asks the server from 30 days back', async () => {
    jest.setSystemTime(new Date(2026, 6, 15, 9, 0));
    seedFeedPage(server, FEED, [COLES, row('june', 'Aldi', -45, '2026-06-15')], 'c1');
    await draw();
    expect(screen.getByText('−⁠$45.00')).toBeTruthy();
    const held = server.hold(SEARCH);
    await pick('Dates', 'Last 30 days');
    await waitFor(() => expect(searches()).toEqual(['/transactions/search?tab=all&q=&from=2026-06-16']));
    expect(screen.queryByText('−⁠$45.00')).toBeNull();
    expect(screen.getByText('−⁠$12.50')).toBeTruthy();
    await act(async () => { held.release(); });
  });

  // [A5]
  it('"All accounts" turns the filter off: back to the feed, no more searches, scroll loading again', async () => {
    seedFeedPage(server, FEED, [COLES, UP_LOADED], 'c1');
    seedSearch([UP_LOADED]);
    await draw();
    await pick('All accounts', 'Up Spending');
    await waitFor(() => expect(screen.queryByText('−⁠$12.50')).toBeNull());
    await pick('Up Spending', 'All accounts');
    expect(await screen.findByText('−⁠$12.50')).toBeTruthy();
    expect(searches()).toHaveLength(1);
    server.once('GET', FEED, { body: { transactions: [], nextCursor: null } });
    await reachListEnd();
    await waitFor(() => expect(olderFeedReads()).toBe(1));
  });

  // [A6] The Account chip lists only accounts in the CURRENT tab's loaded rows.
  it('the account chip still names the chosen account on a tab whose loaded rows hold none of it', async () => {
    seedFeedPage(server, FEED, [COLES, UP_LOADED], 'c1');
    seedFeedPage(server, '/transactions/uncategorized/feed', [COLES], 'u1');
    await draw();
    await pick('All accounts', 'Up Spending');
    await fireEvent.press(screen.getByTestId('tab-uncategorized'));
    await waitFor(() => expect(searches()).toContain('/transactions/search?tab=uncategorized&q=&account=up-spending'));
    expect(screen.queryByText('Account')).toBeNull();
    expect(screen.getByText('Up Spending')).toBeTruthy();
  });
});

