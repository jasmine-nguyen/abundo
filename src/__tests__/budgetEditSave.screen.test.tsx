// WHIT-250: happy-path tap test for the Budget save button. budgetEditIncome only asserts
// render states — nothing ever pressed Save. This presses the real button and asserts
// saveBudget fires once + navigation to the budgets tab, so an onPress rewired to the wrong
// handler (app/budget/edit.tsx) turns it red.
// WHIT-459: budgetEditIncome / budgetEditRollover / budgetPickIncome / budgetPickSavings are
// folded in as child describes at the END of this file. All five share the same ../context +
// expo-router mocks. The shared router fake serves both the edit screen (replace/params) and the
// pick screen (back); each folded block asserts only the handles it needs. Two screens are
// imported (edit + pick).
// WHIT-672: the categories and budget rollups come from the fake server through the real query
// hooks; ../context keeps only the saveBudget writer.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { routerSpies, setParams, resetRouter } from './support/routerMock';
import React from 'react';
import { screen, fireEvent, act, waitFor } from '@testing-library/react-native';
import { expectScrollEdge, hostsOfType, isWithin } from './support/layout';

// Hoisted module-scope mock so the writer is assertable across renders.
const mockSaveBudget = jest.fn(async (_id: string, _amount: number, _rollover?: boolean) => true);

jest.mock('../context', () => require('./support/contextMock').realContextWith(() => ({ saveBudget: mockSaveBudget })));
jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import BudgetEdit from '../../app/budget/edit';
import BudgetPick from '../../app/budget/pick';
import { resetAuth } from './support/authMock';
import { installFakeServer } from './support/fakeServer';
import { refreshInAct, renderWithQueries, useTestQueryClient } from './support/renderWithQueries';
import { COFFEE, LATTE, SALARY } from './support/categories';
import { queryClient } from '../queryClient';
import { startTaps } from './support/tap';
import { pullAndSettle } from './support/pull';

const SPEND = COFFEE;

const server = installFakeServer();
useTestQueryClient();

// What the server holds: the taxonomy, and the budget rollups keyed by category id.
function seedServer(categories: unknown[], budgets: Record<string, unknown> = {}) {
  server.seed('/categories', categories);
  server.seed('/budgets', budgets);
}

// The folded edit tests set their own params; reset to `coffee` centrally so the top-level tests
// get it order-independently.
beforeEach(() => {
  resetRouter();
  mockSaveBudget.mockClear();
  setParams({ categoryId: 'coffee' });
  resetAuth();
});

// Restore any per-test console.error spy even if a test fails mid-body (targets console.error
// only, so jest.setup's console.warn silence stays intact).
afterEach(() => { jest.spyOn(console, 'error').mockRestore(); });

it('pressing Add budget saves the amount once and navigates to the budgets tab', async () => {
  // SPEND category (not Income/Savings) with no existing budget → save button reads 'Add budget'.
  // saveBudget is read off useAppContext(); the categories and budgets come from the server.
  seedServer([SPEND]);
  await renderWithQueries(<BudgetEdit />);

  await fireEvent.changeText(screen.getByPlaceholderText('0'), '300');
  await startTaps(screen.getByText('Add budget'));

  // The real onPress→save()→saveBudget chain fired with the parsed number + the rollover
  // toggle (spend category → the flag is sent; default off), then navigated.
  expect(mockSaveBudget).toHaveBeenCalledTimes(1);
  expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 300, false);
  await waitFor(() => expect(routerSpies.replace).toHaveBeenCalledWith('/(tabs)/budgets'));
});

// ABU-143: saving a target opened from the budget detail page goes back to that page; opened from
// anywhere else (the picker), it lands on the Budgets tab as before.
// [A4] A deep link straight to the edit page (nothing behind it) still lands on the Budgets tab.
it.each([
  ['detail', true, true],
  ['pick', true, false],
  ['detail', false, false],
])('saving when opened from=%s (page behind: %s) returns to the detail page: %s', async (from, canGoBack, backToDetail) => {
  setParams({ categoryId: 'coffee', from });
  routerSpies.canGoBack.mockReturnValue(canGoBack);
  seedServer([SPEND], { coffee: { target: 100, posted: 0, pending: 0 } });
  await renderWithQueries(<BudgetEdit />);

  await fireEvent.changeText(screen.getByPlaceholderText('0'), '250');
  await startTaps(screen.getByText('Update budget'));

  expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 250, false);
  if (backToDetail) {
    await waitFor(() => expect(routerSpies.back).toHaveBeenCalledTimes(1));
    expect(routerSpies.replace).not.toHaveBeenCalled();
    return;
  }
  await waitFor(() => expect(routerSpies.replace).toHaveBeenCalledWith('/(tabs)/budgets'));
  expect(routerSpies.back).not.toHaveBeenCalled();
});

// WHIT-249: an UNEXPECTED saveBudget throw used to leave the Add budget button stuck disabled
// (the caller's setSubmitting(false) sits on the false-return branch, which a throw skips). The
// handler now resets `submitting` in a catch (and re-throws so the guard logs). Fail-on-revert:
// drop the catch → the 2nd press early-returns on the stuck `submitting` flag → saveBudget once.
it('re-enables the Add budget button so a retry runs after saveBudget throws', async () => {
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  seedServer([SPEND]);
  mockSaveBudget.mockRejectedValueOnce(new Error('network blew up'));
  await renderWithQueries(<BudgetEdit />);

  await fireEvent.changeText(screen.getByPlaceholderText('0'), '300');
  await startTaps(screen.getByText('Add budget')); // throws → guard logs
  await startTaps(screen.getByText('Add budget')); // only fires if re-enabled

  expect(mockSaveBudget).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(routerSpies.replace).toHaveBeenCalledWith('/(tabs)/budgets'));
  expect(errorSpy).toHaveBeenCalled();
});

// ABU-86: a second dot used to stay on screen ("1.2.3") while Save sent 1.2. The box now keeps
// one dot, so what's shown is what's saved.
it('keeps one decimal point in the amount box and saves what it shows', async () => {
  seedServer([SPEND]);
  await renderWithQueries(<BudgetEdit />);

  await fireEvent.changeText(screen.getByPlaceholderText('0'), '1.2.3');
  expect(screen.getByPlaceholderText('0').props.value).toBe('1.23');
  await startTaps(screen.getByText('Add budget'));

  expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 1.23, false);
});

// The Save button sits below the amount field, so the keyboard opens over it. The form scroll
// must inset for the keyboard AND keep taps alive. Fail-on-revert: drop the props in
// app/budget/edit.tsx → find() returns undefined.
it('wraps the form in a keyboard-inset, tap-persisting scroll so Save stays reachable', async () => {
  seedServer([SPEND]);
  await renderWithQueries(<BudgetEdit />);
  const formScroll = hostsOfType('RCTScrollView').find(
    (sv) => sv.props.automaticallyAdjustKeyboardInsets === true && sv.props.keyboardShouldPersistTaps === 'handled',
  );
  expect(formScroll).toBeTruthy();
  // Save must live INSIDE that insetted scroll — that's what keeps it reachable over the keyboard.
  expect(isWithin(screen.getByText('Add budget'), formScroll!)).toBe(true);
});

// ABU-99: content scrolling under the title gets a clean edge, on every scroll path of both screens.
it.each([
  ['the budget form', 'coffee', () => <BudgetEdit />],
  ["a Savings category's can't-budget note", 'nest_egg', () => <BudgetEdit />],
  ['the category picker', 'coffee', () => <BudgetPick />],
])('scrolling %s draws the title bar edge, and scrolling back to the top removes it', async (_page, categoryId, page) => {
  setParams({ categoryId });
  seedServer([SPEND, { id: 'nest_egg', name: 'Nest Egg', icon: 'piggy', color: '#8fd4c0', bucket: 'Savings' }]);
  await renderWithQueries(page());
  await expectScrollEdge(hostsOfType('RCTScrollView')[0]);
});

// [A4] (P0) ABU-144: pulling down on the category picker reloads it, so a category added elsewhere appears.
it('pulling down on the category picker shows a category added elsewhere', async () => {
  seedServer([SPEND]);
  await renderWithQueries(<BudgetPick />);
  await screen.findByText(SPEND.name);
  expect(screen.queryByText(SALARY.name)).toBeNull();

  seedServer([SPEND, SALARY]);
  await pullAndSettle();
  expect(await screen.findByText(SALARY.name)).toBeTruthy();
});

// ===== WHIT-169 (folded from budgetEditIncome.screen.test.tsx) =====
// A Savings deep-link to edit.tsx lands on a "can't budget" state.
describe('budgetEditIncome (folded)', () => {
  describe('BudgetEdit — a Savings category lands on a "can\'t budget" state (WHIT-202)', () => {
    it('Savings category: shows the explanatory note, none of the amount/history/save UI', async () => {
      // A deep-link to /budget/edit on a Savings category must NOT show an amount field whose
      // save is doomed to a 400 — it shows a coherent "can't budget" note instead. Fail-on-
      // revert: removing the early-return falls through to the full spend screen (the
      // "<PERIOD> BUDGET" amount label reappears, note gone).
      const SAVINGS = { id: 'nest_egg', name: 'Nest Egg', icon: 'piggy', color: '#8fd4c0', bucket: 'Savings' };
      setParams({ categoryId: 'nest_egg' });
      seedServer([SAVINGS]);
      await renderWithQueries(<BudgetEdit />);

      expect(screen.getByText('Nest Egg')).toBeTruthy();                              // category header still shown
      expect(screen.getByText(/Savings categories track goals, not budgets/)).toBeTruthy();  // the note
      expect(screen.queryByText(/BUDGET$/)).toBeNull();                                // no amount field
    });
  });
});

// ===== budget-rollover (folded from budgetEditRollover.screen.test.tsx) =====
// edit.tsx must WIRE the rollover Switch. mockSaveBudget and routerSpies.replace are the shared
// spies; SPEND and SALARY reuse the outer consts. Own beforeEach re-clears the writer.
describe('budgetEditRollover (folded)', () => {
  beforeEach(() => { mockSaveBudget.mockClear(); });

  it('spend budget: flipping the Smoothing toggle ON makes Save pass rollover=true', async () => {
    setParams({ categoryId: 'coffee' });
    seedServer([SPEND]);
    await renderWithQueries(<BudgetEdit />);

    expect(screen.getByText('Smoothing')).toBeTruthy();                 // the toggle row is shown
    await fireEvent.changeText(screen.getByPlaceholderText('0'), '300');
    await fireEvent(screen.getByRole('switch'), 'valueChange', true);           // user turns rollover ON
    await startTaps(screen.getByText('Add budget'));

    expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 300, true);
    await waitFor(() => expect(routerSpies.replace).toHaveBeenCalledWith('/(tabs)/budgets'));
  });

  it('existing rollover-ON budget SEEDS the toggle on, so Update saves rollover=true unchanged', async () => {
    setParams({ categoryId: 'coffee' });
    // existing budget already has rollover ON — the editor must seed the Switch from it.
    seedServer([SPEND], { coffee: { target: 100, posted: 0, pending: 0, rollover: true, carryover: 0 } });
    await renderWithQueries(<BudgetEdit />);

    expect(screen.getByRole('switch').props.value).toBe(true);            // seeded ON from existing.rollover
    await startTaps(screen.getByText('Update budget'));

    expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 100, true);   // not silently flipped off
  });

  it('income category: no rollover toggle, and Save passes rollover=undefined (spend-only)', async () => {
    setParams({ categoryId: 'salary' });
    seedServer([SALARY]);
    await renderWithQueries(<BudgetEdit />);

    expect(screen.queryByText('Smoothing')).toBeNull();                 // toggle hidden for Income
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    await fireEvent.changeText(screen.getByPlaceholderText('0'), '5000');
    await startTaps(screen.getByText('Add budget'));

    expect(mockSaveBudget).toHaveBeenCalledWith('salary', 5000, undefined);
  });

  // ABU-91: bill spread is gone, so nothing locks Smoothing — an existing rollover budget can
  // turn it off.
  it('existing rollover-ON budget: the switch is enabled, and toggling it OFF saves rollover=false', async () => {
    setParams({ categoryId: 'coffee' });
    seedServer([SPEND], { coffee: { target: 100, posted: 0, pending: 0, rollover: true, carryover: 40 } });
    await renderWithQueries(<BudgetEdit />);

    const smoothingSwitch = screen.getByRole('switch');
    expect(smoothingSwitch.props.value).toBe(true);
    expect(smoothingSwitch.props.disabled).toBeFalsy();
    await fireEvent(smoothingSwitch, 'valueChange', false);
    await startTaps(screen.getByText('Update budget'));

    expect(mockSaveBudget).toHaveBeenCalledWith('coffee', 100, false);
  });
});

// ===== WHIT-69 (folded from budgetPickIncome.screen.test.tsx) =====
// app/budget/pick.tsx lists Income categories in "Add a budget" while hiding already-budgeted ones.
// Renders BudgetPick (imported at module scope). SPEND and SALARY reuse the outer consts; SIDE is
// block-scoped.
describe('budgetPickIncome (folded)', () => {
  const SIDE = { id: 'side_gig', name: 'Side Gig', icon: 'briefcase', color: '#7fd49b', bucket: 'Income' };

  describe('BudgetPick — income is pickable (WHIT-69)', () => {
    it('still hides an income category that already has a budget', async () => {
      // A rollup needs a target above 0, or the budgets read drops it.
      seedServer([SALARY, SIDE], { salary: { target: 1, posted: 0, pending: 0 } });
      await renderWithQueries(<BudgetPick />);
      expect(screen.queryByText('Salary')).toBeNull();          // already budgeted → excluded
      expect(screen.getByText('Side Gig')).toBeTruthy();        // not budgeted → still pickable
    });
  });
});

// ===== WHIT-201 (folded from budgetPickSavings.screen.test.tsx) =====
// Savings categories are NOT budgetable — pick.tsx excludes them (Income stays pickable). SPEND
// and SALARY reuse the outer consts; SAVINGS is block-scoped.
describe('budgetPickSavings (folded)', () => {
  const SAVINGS = { id: 'nest_egg', name: 'Nest Egg', icon: 'home', color: '#C7A8F0', bucket: 'Savings' };

  describe('BudgetPick — Savings is not budgetable (WHIT-201)', () => {
    it('hides a Savings category while still listing spend and income categories', async () => {
      seedServer([SAVINGS, SALARY, SPEND]);
      await renderWithQueries(<BudgetPick />);
      expect(screen.queryByText('Nest Egg')).toBeNull();        // Savings excluded
      expect(screen.getByText('Salary')).toBeTruthy();          // Income still pickable (WHIT-69)
      expect(screen.getByText('Cafes & Coffee')).toBeTruthy();  // spend still pickable
    });
  });
});

// ABU-143: Add a budget never claims "every category already has a budget" when the read failed,
// offers Retry instead, and names a sub-category under its parent.
describe('BudgetPick — load states and names (ABU-143)', () => {
  it('[A1] (P0) a failed first load shows Retry, not the all-budgeted message; Retry lists the categories', async () => {
    seedServer([SPEND]);
    server.once('GET', '/categories', { status: 500 });
    await renderWithQueries(<BudgetPick />);

    expect(screen.queryByText(/Every category already has a budget/)).toBeNull();
    await fireEvent.press(screen.getByTestId('budget-pick-retry'));

    expect(await screen.findByText('Cafes & Coffee')).toBeTruthy();
  });

  it('[A2] (P0) a failed refresh keeps the categories already showing', async () => {
    seedServer([SPEND]);
    await renderWithQueries(<BudgetPick />);
    expect(screen.getByText('Cafes & Coffee')).toBeTruthy();

    server.fail('/budgets', 500);
    await refreshInAct(() => queryClient.refetchQueries());

    expect(screen.getByText('Cafes & Coffee')).toBeTruthy();
    expect(screen.queryByTestId('budget-pick-error')).toBeNull();
  });

  it('[A10] (P0) when the budgets never loaded, an already-budgeted category is not offered as unbudgeted', async () => {
    seedServer([SPEND], { coffee: { target: 100, posted: 0, pending: 0 } });
    server.fail('/budgets', 500);
    await renderWithQueries(<BudgetPick />);

    expect(screen.queryByText('Cafes & Coffee')).toBeNull();
    expect(screen.getByTestId('budget-pick-retry')).toBeTruthy();
  });

  it('[A3] (P1) a sub-category is named under its parent, even when the parent already has a budget', async () => {
    seedServer([SPEND, LATTE], { coffee: { target: 50, posted: 0, pending: 0 } });
    await renderWithQueries(<BudgetPick />);

    expect(screen.getByText('Cafes & Coffee › Lattes')).toBeTruthy();
  });
});

// ABU-143: on a cold cache whose read fails, the edit page offers Retry instead of a bare header.
it('[A5] (P1) edit: a failed first load shows Retry, and Retry brings the amount field', async () => {
  seedServer([SPEND]);
  server.once('GET', '/categories', { status: 500 });
  await renderWithQueries(<BudgetEdit />);

  expect(screen.queryByPlaceholderText('0')).toBeNull();
  await fireEvent.press(screen.getByTestId('budget-edit-retry'));

  expect(await screen.findByPlaceholderText('0')).toBeTruthy();
});
