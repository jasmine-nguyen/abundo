// WHIT-670 — draw <Overlays/> over the real query hooks the way the app opens a pop-up: the tab
// screens underneath have already loaded what the pop-up reads, then the sheet opens. The add-rule
// form fills itself only once, on open (useSheetDraft's lazy init), so opening it before the rules
// and categories have loaded would fill it from empty lists. The Goals hub warms goals the same way,
// so the goal-balance sheet prefills from the saved goal.
// (Not a *.test file, so the jest testMatch never runs it as a suite.)
import React from 'react';
import { jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import type { AppContext } from '../../context';
import { Overlays } from '../../components/Overlays';
import {
  useCategories, useGoalsQuery, useIsAuthed, useRecentTransactionsScreenData, useRulesScreenData, useTransactionResolver,
} from '../../queries';
import { renderWithQueries, WithQueries } from './renderWithQueries';
import type { installFakeServer } from './fakeServer';

// Stands in for the tab screens under the overlay layer.
function ScreensUnderneath() {
  useCategories();
  useRulesScreenData();
  useTransactionResolver();
  useRecentTransactionsScreenData();
  useGoalsQuery(useIsAuthed());
  return null;
}

function OverlaysOverScreens() {
  return (
    <>
      <ScreensUnderneath />
      <Overlays />
    </>
  );
}

/** For a rerender: the same tree, re-wrapped in the query provider. */
export const overlaysTree = () => (
  <WithQueries>
    <OverlaysOverScreens />
  </WithQueries>
);

/**
 * Load the screens with no sheet open, then open `state.sheet`. `setState` points the suite's
 * mocked useAppContext at the state it is given.
 */
export async function openOverlays<S extends { sheet?: unknown }>(state: S, setState: (next: S) => void) {
  setState({ ...state, sheet: null });
  const view = await renderWithQueries(<OverlaysOverScreens />);
  setState(state);
  await act(async () => view.rerender(overlaysTree()));
  return view;
}

/** The context calls a sheet that keeps a draft makes. Clear them with clearFns in beforeEach. */
export const draftSheetFns = () => ({
  setSheet: jest.fn(), readSheetDraft: jest.fn(() => undefined), writeSheetDraft: jest.fn(),
});

export const clearFns = (fns: Record<string, { mockClear: () => void }>) => {
  Object.values(fns).forEach((f) => f.mockClear());
};

/** Seed the categories, open `sheet` over the given context calls, and let its mount-time preview resolve. */
export async function openPreviewSheet(
  server: ReturnType<typeof installFakeServer>, categories: unknown[], sheet: unknown, fns: object,
  setState: (next: AppContext) => void,
) {
  server.seed('/categories', categories);
  const state = { sheet, toast: null, ...fns } as unknown as AppContext;
  const view = await openOverlays(state, setState);
  await act(async () => {});
  return view;
}
