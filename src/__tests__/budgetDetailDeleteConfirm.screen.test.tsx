// WHIT-708 — "Delete budget" asks first. Pressing it opens a native confirm; only the
// destructive "Delete" removes the budget and goes back, "Cancel" does nothing.
import { it, expect, jest, beforeEach } from '@jest/globals';
import { routerSpies, setParams, resetRouter } from './support/routerMock';
import React from 'react';
import { screen, fireEvent, act, waitFor } from '@testing-library/react-native';

const mockDeleteBudget = jest.fn(async (_id: string) => true);

jest.mock('../context', () =>
  require('./support/contextMock').realContextWith(() => ({ deleteBudget: mockDeleteBudget, openPicker: jest.fn() })),
);
jest.mock('../auth', () => require('./support/authMock').authMockModule());

jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import BudgetDetail from '../../app/budget/[id]';
import { resetAuth } from './support/authMock';
import { spyOnAlert } from './support/alertSpy';
import { installFakeServer } from './support/fakeServer';
import { renderWithQueries, useTestQueryClient } from './support/renderWithQueries';
import { COFFEE } from './support/categories';
import { expectScrollEdge, hostsOfType, styleOf } from './support/layout';

const server = installFakeServer();
useTestQueryClient();
const alerts = spyOnAlert();

beforeEach(() => {
  resetRouter();
  setParams({ id: 'coffee' });
  resetAuth();
  mockDeleteBudget.mockClear();
  mockDeleteBudget.mockResolvedValue(true);
  server.seed('/categories', [{ ...COFFEE }]);
  server.seed('/budgets', { coffee: { target: 100, posted: 40, pending: 10 } });
  server.seed('/budgets/coffee/transactions', []);
  server.seed('/paycycle', { length: 30, last_pay_date: '2026-07-01', days_left: 12 });
});

async function openConfirm() {
  await fireEvent.press(screen.getByRole('button', { name: 'Delete budget' }));
  expect(alerts.spy).toHaveBeenCalledTimes(1);
  return alerts.last();
}

it('user must confirm before a budget is deleted; Delete removes it once and goes back', async () => {
  await renderWithQueries(<BudgetDetail />);

  const { title, button } = await openConfirm();

  expect(title).toBe('Delete this budget?');
  // ABU-101: a quiet red text link, not a filled button.
  expect(styleOf(screen.getByTestId('budget-delete')).backgroundColor).toBeUndefined();
  expect(mockDeleteBudget).not.toHaveBeenCalled();
  expect(button('Delete').style).toBe('destructive');

  await act(async () => { await button('Delete').onPress!(); });

  expect(mockDeleteBudget).toHaveBeenCalledTimes(1);
  expect(mockDeleteBudget).toHaveBeenCalledWith('coffee');
  await waitFor(() => expect(routerSpies.back).toHaveBeenCalledTimes(1));
});

it('a failed delete stays on the screen (no navigation) so the user can retry', async () => {
  mockDeleteBudget.mockResolvedValue(false);
  await renderWithQueries(<BudgetDetail />);

  const { button } = await openConfirm();
  await act(async () => { await button('Delete').onPress!(); });

  expect(mockDeleteBudget).toHaveBeenCalledTimes(1);
  expect(routerSpies.back).not.toHaveBeenCalled();
});

it('user can cancel the confirm and the budget is kept', async () => {
  await renderWithQueries(<BudgetDetail />);

  const { button } = await openConfirm();
  const cancel = button('Cancel');
  expect(cancel.style).toBe('cancel');
  await act(async () => { await cancel.onPress?.(); });

  expect(mockDeleteBudget).not.toHaveBeenCalled();
  expect(routerSpies.back).not.toHaveBeenCalled();
  expect(screen.getByText('Delete budget')).toBeTruthy();
});

// ABU-99: content scrolling under the title gets a clean edge.
it('scrolling the budget page draws the title bar edge, and scrolling back to the top removes it', async () => {
  await renderWithQueries(<BudgetDetail />);
  await expectScrollEdge(hostsOfType('RCTScrollView')[0]);
});
