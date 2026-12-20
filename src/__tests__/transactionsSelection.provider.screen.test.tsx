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
import { renderWithApp } from './support/renderWithApp';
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
