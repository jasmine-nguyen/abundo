// ABU-113 — the real root layout over the real expo-router Stack on the Duo's wide inner screen:
// a page pushed onto the root stack sits in the readable column, while the tabs stay full width.
// Only the launch side effects and app-wide providers are stand-ins; the Stack and its
// screenLayout run for real.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';
import { act, waitFor } from '@testing-library/react-native';
import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import type { TestInstance } from 'test-renderer';
import { styleOf } from './support/layout';
import { READABLE_MAX_WIDTH } from '../hooks/useWideLayout';
import { installFakeServer } from './support/fakeServer';
import { useTestQueryClient } from './support/renderWithQueries';
import { seedBudgets } from './support/budgetsTab';
import { queryClient } from '../queryClient';
import { useBudgetsScreenData } from '../queries';
import { loadFailureReason } from '../apiError';
import { resetAuth } from './support/authMock';
import { recordAppState, setConnected, staleAtOnce } from './support/appForeground';

jest.mock('../hooks/useWideLayout', () => require('./support/wideLayoutMock').wideLayoutMockModule(() => true));
jest.mock('expo',() => require('./support/expoNativeMock').expoNativeMockModule());
jest.mock('expo-modules-core', () => require('./support/expoNativeMock').expoNativeMockModule(), { virtual: true });
jest.mock('../push', () => require('./support/rootLayoutMock').pushMock());
jest.mock('@expo-google-fonts/inter', () => require('./support/rootLayoutMock').interFontsMock(() => true));
jest.mock('@expo-google-fonts/inter-tight', () => require('./support/rootLayoutMock').interTightFontsMock());
jest.mock('expo-splash-screen', () => require('./support/rootLayoutMock').splashScreenMock());
jest.mock('expo-status-bar', () => require('./support/rootLayoutMock').statusBarMock());
jest.mock('../context', () => require('./support/rootLayoutMock').appProviderMock());
jest.mock('../AuthGate', () => require('./support/rootLayoutMock').authGateMock());
jest.mock('../chat/ChatContext', () => require('./support/rootLayoutMock').chatProviderMock());
jest.mock('../chat/ChatSheet', () => require('./support/rootLayoutMock').chatSheetMock());
jest.mock('../components/Overlays', () => require('./support/rootLayoutMock').overlaysMock());
jest.mock('../components/NotificationRouter', () => require('./support/rootLayoutMock').notificationRouterMock());
jest.mock('../hooks/useWidgetSync', () => require('./support/rootLayoutMock').widgetSyncMock());
jest.mock('../auth', () => require('./support/authMock').authMockModule());

import RootLayout from '../../app/_layout';

const cappedAbove = (node: TestInstance) => {
  for (let host = node.parent; host; host = host.parent) {
    if (styleOf(host).maxWidth === READABLE_MAX_WIDTH) return true;
  }
  return false;
};

const renderApp = (initialUrl: string) =>
  renderRouter(
    {
      _layout: RootLayout,
      '(tabs)/_layout': () => <Slot />,
      '(tabs)/budgets':() => <Text testID="page">Budgets</Text>,
      'budget/edit': () => <Text testID="page">Edit budget</Text>,
    },
    { initialUrl },
  );

describe('root stack on a wide screen', () => {
  // [A1] a full-screen page gets the readable column through the real Stack's screenLayout
  it('/budget/edit sits in the readable column', async () => {
    await renderApp('/budget/edit');
    expect(cappedAbove(screen.getByTestId('page'))).toBe(true);
  });

  // [A2] the tabs lay out their own wide screens, so they are not capped
  it('the tabs stay full width', async () => {
    await renderApp('/budgets');
    expect(cappedAbove(screen.getByTestId('page'))).toBe(false);
  });
});

// ABU-34 — the app reloads the screen's reads when it comes back to the front, or when the
// connection returns, without the user changing screens.
describe('refreshing when the app comes back', () => {
  const server = installFakeServer();
  useTestQueryClient();
  const setStaleTime = staleAtOnce();
  let setAppState: (state: string) => Promise<void>;
  let comeBack: () => Promise<void>;
  const budgetsReads = () => server.sent('GET', '/budgets').length;
  let shown: ReturnType<typeof useBudgetsScreenData> | undefined;
  const BudgetsProbe = () => {
    shown = useBudgetsScreenData();
    return <Text testID="page">Budgets</Text>;
  };

  beforeEach(() => {
    resetAuth();
    seedBudgets(server);
    shown = undefined;
    ({ setAppState, comeBack } = recordAppState());
  });
  afterEach(async () => {
    await setAppState('active');
    await setConnected(true);
    jest.restoreAllMocks();
  });

  const renderBudgets = () =>
    renderRouter({ _layout: RootLayout, '(tabs)/_layout': () => <Slot />, '(tabs)/budgets': BudgetsProbe }, { initialUrl: '/budgets' });

  it("re-asks the Budgets screen's reads when the app comes back to the front", async () => {
    await renderBudgets();
    await waitFor(() => expect(budgetsReads()).toBe(1));

    await comeBack();

    await waitFor(() => expect(budgetsReads()).toBe(2));
  });

  // A read asked with no signal fails into "You look offline" instead of waiting with an empty screen.
  it('shows "You look offline" while the signal is gone, then reloads by itself when it returns', async () => {
    await renderBudgets();
    await waitFor(() => expect(budgetsReads()).toBe(1));

    await setConnected(false);
    server.once('GET', '/budgets', 'dropped');
    await comeBack();
    await waitFor(() => expect(shown?.isError).toBe(true));
    expect(budgetsReads()).toBe(2);
    expect(loadFailureReason(shown?.error)).toBe('You look offline. Check your connection and retry.');

    await setConnected(true);

    await waitFor(() => expect(budgetsReads()).toBe(3));
    await waitFor(() => expect(shown?.budgets.map((budget) => budget.budget)).toEqual([100]));
    expect(shown?.isError).toBe(false);
  });

  // [A1] [A2] Reads still inside their fresh window are not asked again.
  it.each([
    ['comes back to the front', () => comeBack()],
    ['regains signal', async () => { await setConnected(false); await setConnected(true); }],
  ])('does not re-ask fresh reads when the app %s', async (_case, event) => {
    setStaleTime(60_000);
    await renderBudgets();
    await waitFor(() => expect(shown?.budgets.map((budget) => budget.budget)).toEqual([100]));
    expect(budgetsReads()).toBe(1);

    await event();
    await act(async () => undefined);

    expect(budgetsReads()).toBe(1);
  });
});
