// ABU-140 — the Categories list (src/screens/CategoryListView.tsx): a failed first read shows an
// error with Retry instead of "No categories yet", and subcategories nest under their parent, each
// opening its own spending page. Real query hooks over the fake server.
import { it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { screen, fireEvent, waitFor } from '@testing-library/react-native';
import { installFakeServer } from './support/fakeServer';
import { renderWithQueries, useTestQueryClient } from './support/renderWithQueries';
import { resetAuth } from './support/authMock';
import { resetRouter, routerSpies } from './support/routerMock';
import { COFFEE_RECORD, LATTE, GROCERIES_RECORD } from './support/categories';
import { pullAndSettle } from './support/pull';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import { CategoryListView } from '../screens/CategoryListView';

const server = installFakeServer();
useTestQueryClient();

beforeEach(() => {
  resetAuth();
  resetRouter();
  server.seed('/categories', [COFFEE_RECORD, { ...LATTE, color: undefined }]);
});

// [A1] (P0) A failed first read is an error with Retry, never "No categories yet."; Retry recovers.
it('a failed load shows the error with Retry, and Retry lists the categories', async () => {
  server.once('GET', '/categories', { status: 500 });
  await renderWithQueries(<CategoryListView />);
  expect(screen.getByTestId('categories-error')).toBeTruthy();
  expect(screen.queryByText('No categories yet.')).toBeNull();

  await fireEvent.press(screen.getByTestId('categories-retry'));
  await waitFor(() => expect(screen.getByText(COFFEE_RECORD.name)).toBeTruthy());
  expect(screen.queryByTestId('categories-error')).toBeNull();
});

// [A2] (P0) A subcategory nests under its parent (folding the parent hides it), and tapping it
// opens its own spending page.
it('a subcategory folds under its parent and opens its own spending page', async () => {
  await renderWithQueries(<CategoryListView />);
  await fireEvent.press(screen.getByText(LATTE.name));
  expect(routerSpies.push.mock.calls).toEqual([[`/category/${LATTE.id}?cycle=0`]]);

  await fireEvent.press(screen.getByTestId(`category-list-row-toggle-${COFFEE_RECORD.id}`));
  expect(screen.queryByText(LATTE.name)).toBeNull();
  expect(screen.getByText(COFFEE_RECORD.name)).toBeTruthy();
});

// [A3] (P0) ABU-144: pulling down reloads the list, so a category added elsewhere appears.
it('pulling down reloads the categories, showing one added elsewhere', async () => {
  await renderWithQueries(<CategoryListView />);
  expect(screen.queryByText(GROCERIES_RECORD.name)).toBeNull();

  server.seed('/categories', [COFFEE_RECORD, LATTE, GROCERIES_RECORD]);
  await pullAndSettle();
  expect(await screen.findByText(GROCERIES_RECORD.name)).toBeTruthy();
});
