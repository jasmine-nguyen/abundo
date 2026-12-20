// WHIT-692 — draw a screen inside the REAL AppProvider (over the app's queryClient singleton), so
// its save/delete buttons run the real writers against the fake server. A probe inside the
// provider records every toast shown and the open sheet, for tests to read what the user sees.
// Call resetAppProbe() in beforeEach. (Not a *.test file, so the jest testMatch never runs it.)
import React, { useEffect } from 'react';
import { jest } from '@jest/globals';
import { act, render, renderHook } from '@testing-library/react-native';
import { AppProvider, useAppContext, TOAST_ACTION_MS, type Sheet } from '../../context';
import { queryClient } from '../../queryClient';
import type { Category, Transaction } from '../../types';
import { WithQueries, settle, refreshInAct } from './renderWithQueries';
import { seedTransactionsCache } from './transactionsCache';
import { GROCERIES } from './categories';

let toasts: string[] = [];
let sheet: Sheet = null;
let latestContext: ReturnType<typeof useAppContext> | null = null;

function AppProbe() {
  const app = useAppContext();
  useEffect(() => {
    if (app.toast !== null) toasts.push(app.toast);
  }, [app.toast]);
  sheet = app.sheet;
  latestContext = app;
  return null;
}

export const shownToasts = (): string[] => toasts;
export const currentSheet = (): Sheet => sheet;
// The live app context inside renderWithApp, to call a writer the screen under test has no button for.
export const appContext = () => latestContext!;

/** ABU-142: run out a toast's Undo window on the fake clock, so an undoable delete sends. */
export const endUndoWindow = () => act(() => { jest.advanceTimersByTime(TOAST_ACTION_MS); });

export function resetAppProbe() {
  toasts = [];
  sheet = null;
  latestContext = null;
}

/** The bare AppProvider, for renderHook's `wrapper` option. */
export const appProviderWrapper = ({ children }: { children: React.ReactNode }) => <AppProvider>{children}</AppProvider>;

/** Seed the feed (if given), the categories (Groceries by default) and an empty budget, then mount the AppProvider hook and return its result. */
export async function mountAppContext(transactions?: readonly Partial<Transaction>[], categories: Category[] = [{ ...GROCERIES }]) {
  if (transactions) seedTransactionsCache(queryClient, transactions);
  queryClient.setQueryData(['categories'], categories);
  queryClient.setQueryData(['budgets', 14], {});
  return (await renderHook(() => useAppContext(), { wrapper: appProviderWrapper })).result;
}

/** AppProvider under the singleton queryClient, as app/_layout.tsx mounts it, for renderHook tests that also read queries. */
export const queriesAppWrapper = ({ children }: { children: React.ReactNode }) => <WithQueries><AppProvider>{children}</AppProvider></WithQueries>;

export function WithApp({ children }: { children: React.ReactNode }) {
  return (
    <WithQueries>
      <AppProvider>
        <AppProbe />
        {children}
      </AppProvider>
    </WithQueries>
  );
}

/** Render inside the real AppProvider, wait until the first reads have settled, then flush their redraw. */
export async function renderWithApp(ui: React.ReactElement) {
  const view = await render(<WithApp>{ui}</WithApp>);
  await settle();
  return view;
}

/** Redraw a renderWithApp view (e.g. after a mocked hook changes) and flush the redraw. */
export const redrawWithApp = (view: Awaited<ReturnType<typeof renderWithApp>>, ui: React.ReactElement) =>
  refreshInAct(() => view.rerender(<WithApp>{ui}</WithApp>));
