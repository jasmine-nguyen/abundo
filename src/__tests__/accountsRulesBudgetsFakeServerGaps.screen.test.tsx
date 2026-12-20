// WHIT-688 slice 2 — QA gaps over the fake server for the Accounts tab, account detail and Rules
// screens: recovery after Retry (not just a re-request), and a balances-only failure that must not
// blank the cards. Real ../queries + ../api; only fetch is faked. The screens draw inside the real
// AppProvider (WHIT-692).
import { it, expect, jest, beforeEach, describe } from '@jest/globals';
import React from 'react';
import { screen, fireEvent, waitFor } from '@testing-library/react-native';
import { installFakeServer, seedFeedPage } from './support/fakeServer';
import { SUBSCRIPTIONS } from './support/categories';
import { useTestQueryClient, settle } from './support/renderWithQueries';
import { renderWithApp, resetAppProbe } from './support/renderWithApp';
import { resetAuth } from './support/authMock';
import { setParams, resetRouter } from './support/routerMock';
import { accountBalance as bal } from './support/accountBalance';
import { expectScrollEdge, virtualLists } from './support/layout';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import Accounts from '../../app/(tabs)/accounts';
import AccountDetail from '../../app/account/[id]';
import Rules from '../../app/rules';

const server = installFakeServer();
useTestQueryClient();

const ROW = {
  transaction_id: 't1', date: '2026-07-01', authorized_date: '2026-07-01',
  description: 'WOOLWORTHS', merchant_name: 'Woolworths', amount: -42, account_id: 'a1',
  account_name: 'ANZ', category: null, status: 'posted', type: 'purchase', counts_to_budget: true,
};

beforeEach(() => {
  resetAuth();
  resetAppProbe();
  resetRouter();
});

describe('Accounts tab', () => {
  // [A1] Retry after a cold failure, once the server recovers, draws the cards. Fail-on-revert:
  // wire onRetry to a no-op → the error stays and no card appears.
  it('[A1] Retry after a cold failure draws the cards once the server answers', async () => {
    seedFeedPage(server, '/transactions/feed', [ROW]);
    server.fail('/transactions/feed', 500);
    await renderWithApp(<Accounts />);
    expect(screen.getByTestId('accounts-error')).toBeTruthy();

    server.seed('/accounts/balances', [bal({ amount: 250.5 })]);
    // Recover: the next feed read answers (a queued reply wins over the standing failure).
    server.once('GET', '/transactions/feed', { body: { transactions: [ROW], nextCursor: null } });
    const balanceReads = server.sent('GET', '/accounts/balances').length;
    await fireEvent.press(screen.getByTestId('accounts-retry'));
    expect(await screen.findByText('ANZ')).toBeTruthy();
    expect(screen.queryByTestId('accounts-error')).toBeNull();
    // Retry also re-reads the STORED balances (cheap, no live bank call).
    await waitFor(() => expect(server.sent('GET', '/accounts/balances').length).toBe(balanceReads + 1));
    expect(server.sent('POST', '/accounts/balances/refresh')).toHaveLength(0);
    expect(await screen.findByText('$250.50')).toBeTruthy();
    await settle();
  });

  // [A2] A balances outage alone must not blank the cards or show the list error: the card
  // shows the "Updating…" placeholder. Fail-on-revert: fold the balances error into isError → error state.
  it('[A2] a failed balances read keeps the cards with the "Updating…" placeholder, no error', async () => {
    seedFeedPage(server, '/transactions/feed', [ROW]);
    server.fail('/accounts/balances', 500);
    await renderWithApp(<Accounts />);
    expect(screen.getByText('ANZ')).toBeTruthy();
    expect(screen.getByText('Updating…')).toBeTruthy();
    expect(screen.queryByTestId('accounts-error')).toBeNull();
  });
});

describe('Account detail', () => {
  // [A5] The screen keeps only this account's rows, even if the list holds another account's.
  // Fail-on-revert: stop filtering by account_id → the other account's row shows.
  it('[A5] shows only the opened account\'s rows', async () => {
    setParams({ id: 'a1' });
    seedFeedPage(server, '/transactions/feed', [ROW, { ...ROW, transaction_id: 't2', merchant_name: 'Other shop', account_id: 'a2', account_name: 'Up' }]);
    await renderWithApp(<AccountDetail />);
    expect(screen.getByText('Woolworths')).toBeTruthy();
    expect(screen.queryByText('Other shop')).toBeNull();
  });

  // [A6] A balances outage keeps the list and shows no hero and no error.
  it('[A6] a failed balances read keeps the list, with no balance hero and no error', async () => {
    setParams({ id: 'a1' });
    seedFeedPage(server, '/transactions/feed', [ROW]);
    server.fail('/accounts/balances', 500);
    await renderWithApp(<AccountDetail />);
    expect(screen.getByText('Woolworths')).toBeTruthy();
    expect(screen.queryByTestId('account-balance')).toBeNull();
    expect(screen.queryByTestId('account-error')).toBeNull();
  });

  // [A7] Retry after a cold failure draws the list once the server answers.
  it('[A7] Retry after a cold failure draws the list once the server answers', async () => {
    setParams({ id: 'a1' });
    server.fail('/transactions/feed', 500);
    await renderWithApp(<AccountDetail />);
    expect(screen.getByTestId('account-error')).toBeTruthy();
    server.once('GET', '/transactions/feed', { body: { transactions: [ROW], nextCursor: null } });
    await fireEvent.press(screen.getByTestId('account-retry'));
    expect(await screen.findByText('Woolworths')).toBeTruthy();
    expect(screen.queryByTestId('account-error')).toBeNull();
    await settle();
  });
});

describe('Rules', () => {
  // [A8] Retry after a failure draws the rules once the server answers (not just a re-request).
  it('[A8] Retry after a failure draws the rules once the server answers', async () => {
    server.seed('/categories', [SUBSCRIPTIONS]);
    server.fail('/rules', 500);
    await renderWithApp(<Rules />);
    expect(screen.getByText('Could not load your rules.')).toBeTruthy();
    server.once('GET', '/rules', { body: [{ id: 'e1', field: 'description', operator: 'contains', value: 'NETFLIX', categoryId: 'subs' }] });
    await fireEvent.press(screen.getByTestId('rules-retry'));
    expect(await screen.findByText('NETFLIX')).toBeTruthy();
    expect(screen.getByText('Subscriptions')).toBeTruthy();
    expect(screen.queryByText('Could not load your rules.')).toBeNull();
    expect(screen.getByText(/You have 1 active rule/)).toBeTruthy();
    await settle();
  });

  // ABU-99: content scrolling under the title gets a clean edge.
  it('scrolling the rules list draws the title bar edge, and scrolling back to the top removes it', async () => {
    server.seed('/categories', [SUBSCRIPTIONS]);
    server.seed('/rules', [{ id: 'e1', field: 'description', operator: 'contains', value: 'NETFLIX', categoryId: 'subs' }]);
    await renderWithApp(<Rules />);
    await expectScrollEdge(virtualLists()[0]);
    await settle();
  });
});
