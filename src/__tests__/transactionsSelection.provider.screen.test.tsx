// ABU-139 — selecting over a search on the Transactions tab. Selection mode keeps the search and
// its results, "Select all (N)" picks exactly the rows shown (including a match only the server
// search found, deeper than the loaded feed), and Exclude saves them all in ONE batch PATCH.
// Real screen + AppProvider over the fake server.
import { it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { screen, fireEvent, waitFor } from '@testing-library/react-native';
import { txn } from './factory';
import { installFakeServer, seedFeedPage } from './support/fakeServer';
import { useTestQueryClient } from './support/renderWithQueries';
import { renderWithApp, shownToasts } from './support/renderWithApp';
import { resetListTabs } from './support/listTabsScreen';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import Transactions from '../../app/(tabs)/transactions';

const server = installFakeServer();
useTestQueryClient();

const FEED = '/transactions/feed';
const SEARCH = '/transactions/search';

const WOOLIES = txn({ transaction_id: 'w1', amount: -42, account_id: 'a1' });
const COLES = txn({ transaction_id: 'c1', merchant_name: 'Coles', description: 'COLES', amount: -7, account_id: 'a1' });
// Only the server search holds this one: it sits deeper in history than the loaded feed page.
const WOOLIES_DEEP = txn({ transaction_id: 'w-old', amount: -77, date: '2024-02-03', authorized_date: '2024-02-03', account_id: 'a2' });

beforeEach(() => {
  resetListTabs(server);
  seedFeedPage(server, FEED, [WOOLIES, COLES]);
  server.seed(SEARCH, { transactions: [WOOLIES, WOOLIES_DEEP], truncated: false });
});

it('Select keeps the search; Select all picks exactly the shown matches; Exclude saves them in one batch', async () => {
  await renderWithApp(<Transactions />);
  await fireEvent.changeText(screen.getByPlaceholderText('Search transactions'), 'wool');
  expect(await screen.findByText('−⁠$77.00', {}, { timeout: 3000 })).toBeTruthy();
  expect(screen.queryByText('−⁠$7.00')).toBeNull();

  await fireEvent.press(screen.getByText('Select'));
  expect(screen.getByPlaceholderText('Search transactions').props.value).toBe('wool');
  expect(screen.queryByLabelText('Select Coles')).toBeNull();

  await fireEvent.press(screen.getByText(/Select all \(2\)/));
  expect(screen.getByText('2 selected')).toBeTruthy();

  await fireEvent.press(screen.getByText('Exclude'));
  await waitFor(() => expect(server.sent('PATCH', '/transactions')).toHaveLength(1));
  const { updates } = server.sent('PATCH', '/transactions')[0].body as { updates: { id: string }[] };
  expect(updates.map((u) => u.id).sort()).toEqual(['w-old', 'w1']);
  for (const update of updates) expect(update).toMatchObject({ budget_excluded: true });
  expect(updates.every((u) => !('category' in u))).toBe(true);
});

const pressSelectAll = () => fireEvent.press(screen.getByText(/Select all \(/));
const batchUpdates = (n = 0) =>
  (server.sent('PATCH', '/transactions')[n].body as { updates: Record<string, unknown>[] }).updates;

// [A1] Q3: Tag ADDS to each charge's tags. A charge that already has it (any casing) or sits at the
// 20-tag cap is left out of the batch, so the server never 400s the whole batch over one row.
it('bulk Tag adds the tag and keeps existing ones, skipping a charge that has it or is at the cap', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `t${i}`);
  seedFeedPage(server, FEED, [
    txn({ transaction_id: 'fresh', tags: ['trip'] }),
    txn({ transaction_id: 'has', merchant_name: 'Coles', description: 'COLES', tags: ['Work'] }),
    txn({ transaction_id: 'full', merchant_name: 'Aldi', description: 'ALDI', tags: twenty }),
  ]);
  await renderWithApp(<Transactions />);
  await fireEvent.press(await screen.findByText('Select'));
  await pressSelectAll();
  await fireEvent.press(screen.getByText('Tag'));
  await fireEvent.changeText(screen.getByPlaceholderText('Tag'), '  work ');
  await fireEvent.press(screen.getByText('Add'));

  await waitFor(() => expect(server.sent('PATCH', '/transactions')).toHaveLength(1));
  expect(batchUpdates()).toEqual([{ id: 'fresh', account_id: 'a1', tags: ['trip', 'work'] }]);
});

// [A2] A charge the server didn't save rolls back to its own old flag; the saved one keeps its
// new flag, so re-selecting it offers Include, which sends budget_excluded false [A3].
it('bulk Exclude rolls back only the charge that failed to save; Include un-excludes', async () => {
  server.once('PATCH', '/transactions', { body: { results: [
    { id: 'w1', status: 'updated' }, { id: 'c1', status: 'not_found' },
  ] } });
  await renderWithApp(<Transactions />);
  await fireEvent.press(await screen.findByText('Select'));
  await pressSelectAll();
  await fireEvent.press(screen.getByText('Exclude'));
  await waitFor(() => expect(server.sent('PATCH', '/transactions')).toHaveLength(1));
  await waitFor(() => expect(shownToasts()).toHaveLength(1));

  await fireEvent.press(screen.getByText('Select'));
  await fireEvent.press(screen.getByLabelText('Select Coles'));
  expect(screen.getByText('Exclude')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Select Coles'));
  await fireEvent.press(screen.getByLabelText('Select Woolworths'));
  await fireEvent.press(screen.getByText('Include'));

  await waitFor(() => expect(server.sent('PATCH', '/transactions')).toHaveLength(2));
  expect(batchUpdates(1)).toEqual([{ id: 'w1', account_id: 'a1', budget_excluded: false }]);
});

// [A4] Narrowing the search after selecting hides a selected row: the bulk action only touches
// the rows still on screen.
it('a bulk action skips selected rows a narrowed search has hidden', async () => {
  await renderWithApp(<Transactions />);
  await fireEvent.press(await screen.findByText('Select'));
  await pressSelectAll();
  expect(screen.getByText('2 selected')).toBeTruthy();

  await fireEvent.changeText(screen.getByPlaceholderText('Search transactions'), 'wool');
  await waitFor(() => expect(screen.queryByLabelText('Select Coles')).toBeNull());
  await fireEvent.press(screen.getByText('Exclude'));

  await waitFor(() => expect(server.sent('PATCH', '/transactions')).toHaveLength(1));
  expect(batchUpdates().map((u) => u.id)).toEqual(['w1']);
});
