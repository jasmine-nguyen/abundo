// Screen test: the Rules screen (WHIT-52 Slice 2). Verifies the
// error+retry state and that a loaded rule renders + its trash button deletes it. Runs over the
// fake server inside the real AppProvider (WHIT-692): the real useRulesScreenData + useCategories
// read the seeded GET /rules + /categories, and the real deleteRule/setSheet run — the server's
// request log shows the DELETE, and the probe shows the toast and the open sheet.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import React from 'react';
import { screen, fireEvent, act, waitFor } from '@testing-library/react-native';
import type { RuleRecord } from '../api';
import { installFakeServer } from './support/fakeServer';
import { COFFEE_RECORD, SUBSCRIPTIONS } from './support/categories';
import { useTestQueryClient, refreshInAct, settle as settleQueries } from './support/renderWithQueries';
import { renderWithApp, shownToasts, currentSheet, resetAppProbe, appContext, endUndoWindow } from './support/renderWithApp';
import { resetAuth } from './support/authMock';
import { queryClient } from '../queryClient';
import { rulesKey } from '../queryKeys';
import { fireFocus } from './support/routerMock';
import { withInsets, DUO_SIDEWAYS_INSETS } from './support/safeAreaMock';
import { styleOf } from './support/layout';
import { seedTransactionsCache } from './support/transactionsCache';
import { colesTxn } from './factory';
import { pullAndSettle } from './support/pull';

jest.mock('../auth', () => require('./support/authMock').authMockModule());

// Header pulls in expo-router (a native module that can't load headlessly) and
// isn't under test here — stub it out so the screen renders in jest. The right slot (the "+"
// button) still renders so it can be tapped.
jest.mock('../components/Header', () => ({ Header: ({ right }: { right?: React.ReactNode }) => right ?? null }));
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

import Rules from '../../app/rules';
import { Overlays } from '../components/Overlays';

const server = installFakeServer();
useTestQueryClient();

const COFFEE = { ...COFFEE_RECORD, color: '#e8a87c' };

const rule = (id: string, value: string, categoryId: string): RuleRecord => (
  { id, field: 'description', operator: 'contains', value, categoryId }
);
const NETFLIX = rule('e1', 'NETFLIX', 'subs');
const TWO_RULES = [NETFLIX, rule('e2', 'STARBUCKS', 'coffee')];
const rulesReads = () => server.sent('GET', '/rules');

// WHIT-354: the search filter is debounced (250ms), so a filter assertion after
// changeText/clear must first advance the fake clock. settle() does exactly that.
const settle = () => act(() => { jest.advanceTimersByTime(250); });
async function search(text: string) {
  await fireEvent.changeText(screen.getByLabelText('Search rules'), text);
  await settle();
}

// The query library hands its screen updates over on a timer, which the fake clock holds back:
// run it once the first load has landed. The fake server replies with promises, which fake timers never hold back.
const flush = () => act(async () => { jest.runOnlyPendingTimers(); });
// ABU-142: tap a rule's trash button, let the Undo window run out, then let the real DELETE and
// its follow-up reads land.
async function deleteRule(id: string) {
  await fireEvent.press(screen.getByTestId(`delete-rule-${id}`));
  await endUndoWindow();
  await waitFor(() => expect(server.sent('DELETE', `/rules/${id}`)).toHaveLength(1));
  await settleQueries();
  await flush();
}

beforeEach(() => {
  jest.useFakeTimers();
  resetAuth();
  resetAppProbe();
  server.seed('/categories', [SUBSCRIPTIONS, COFFEE]);
});

afterEach(() => {
  jest.useRealTimers();
});

it('shows an error with a retry that refetches', async () => {
  server.fail('/rules', 500);
  await renderWithApp(<Rules />);
  expect(screen.getByText('Could not load your rules.')).toBeTruthy();
  // Pressing by visible text alone would pass for a bare Pressable too, so lock the button role.
  const retry = screen.getByTestId('rules-retry');
  expect(retry.props.accessibilityRole).toBe('button');
  expect(rulesReads()).toHaveLength(1);
  await fireEvent.press(retry);
  await waitFor(() => expect(rulesReads()).toHaveLength(2));
  await settleQueries();
});

it('renders a rule and deletes it via the trash button', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  expect(screen.getByText('NETFLIX')).toBeTruthy();
  expect(screen.getByText('Subscriptions')).toBeTruthy();
  await deleteRule('e1');
  expect(screen.queryByText('NETFLIX')).toBeNull();
  expect(shownToasts()).toEqual(['Rule deleted']);
});

it('a failed delete puts the rule back and toasts', async () => {
  server.seed('/rules', [NETFLIX]);
  server.once('DELETE', '/rules/e1', { status: 500 });
  await renderWithApp(<Rules />);
  await deleteRule('e1');
  expect(screen.getByText('NETFLIX')).toBeTruthy();
  expect(shownToasts()).toEqual(['Rule deleted', 'Could not delete rule. Please try again.']);
});

it('Undo after deleting a rule puts it back and sends no delete (ABU-142)', async () => {
  server.seed('/rules', TWO_RULES);
  await renderWithApp(<><Rules /><Overlays /></>);
  await fireEvent.press(screen.getByTestId('delete-rule-e1'));
  await settleQueries();
  expect(screen.queryByText('NETFLIX')).toBeNull();
  expect(server.sent('DELETE', '/rules/e1')).toHaveLength(0);

  await fireEvent.press(screen.getByTestId('toast-action'));
  await settleQueries();
  expect(screen.getByText('NETFLIX')).toBeTruthy();

  await endUndoWindow();
  await settleQueries();
  expect(server.sent('DELETE', '/rules/e1')).toHaveLength(0);
  expect(screen.getByText('NETFLIX')).toBeTruthy();
  expect(screen.getByText('STARBUCKS')).toBeTruthy();
});

// ABU-48: a rule still being created shows under a temporary id. Its delete and edit taps must be
// switched off until the create lands, or a DELETE /rules/tmp-… removes nothing on the server and
// the rule comes back. Once the create lands, the row deletes by its real id.
it('a rule that is still saving cannot be deleted or edited until it lands (ABU-48)', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  await flush();
  const create = server.hold('/rules');
  // No clock run while the create is held: the request's timeout would fire and fail the save.
  await refreshInAct(() => { void appContext().saveManualRule('SPOTIFY', 'subs'); });

  const trash = () => screen.getByTestId(/^delete-rule-tmp-/);
  const edit = () => screen.getByTestId(/^edit-rule-tmp-/);
  await fireEvent.press(trash());
  // Without the fix the row hides behind a 'Rule deleted' toast, and the Undo window then sends DELETE /rules/tmp-…
  expect(shownToasts()).not.toContain('Rule deleted');
  expect(screen.getByText('SPOTIFY')).toBeTruthy();
  expect(server.sentUnder('DELETE', '/rules/tmp-').map((request) => request.path)).toEqual([]);
  await fireEvent.press(edit());
  expect(currentSheet()).toBeNull();
  expect(trash().props.accessibilityState?.disabled).toBe(true);
  expect(edit().props.accessibilityState?.disabled).toBe(true);

  create.release();
  await settleQueries();
  await flush();
  const serverId = screen.getByTestId(/^delete-rule-rule-/).props.testID.replace('delete-rule-', '');
  await deleteRule(serverId);
  expect(screen.queryByText('SPOTIFY')).toBeNull();
});

// [A2] ABU-48: a rule minted by filing a charge ("every Coles charge") is locked the same way.
it('a rule minted by filing a charge is locked until its create lands (ABU-48)', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  await flush();
  seedTransactionsCache(queryClient, [colesTxn({ transaction_id: 't1' })]);
  const create = server.hold('/rules');
  await refreshInAct(() => { appContext().setSheet({ mode: 'confirm', txId: 't1', categoryId: 'subs' }); });
  await refreshInAct(() => { void appContext().applyCategory('all'); });

  // The minted row is whichever rule row isn't NETFLIX's, whatever its temp id looks like.
  const minted = (action: 'edit' | 'delete') =>
    screen.getAllByTestId(new RegExp(`^${action}-rule-`)).find((button) => button.props.testID !== `${action}-rule-e1`)!;
  expect(minted('delete').props.accessibilityState?.disabled).toBe(true);
  expect(minted('edit').props.accessibilityState?.disabled).toBe(true);
  await fireEvent.press(minted('delete'));
  expect(shownToasts()).not.toContain('Rule deleted');

  create.release();
  await settleQueries();
  await flush();
  expect(minted('delete').props.testID).toMatch(/^delete-rule-rule-/);
  expect(minted('delete').props.accessibilityState?.disabled).toBe(false);
});

it('tapping a rule body opens the edit sheet with its id', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  await fireEvent.press(screen.getByTestId('edit-rule-e1'));
  expect(currentSheet()).toEqual({ mode: 'addrule', ruleId: 'e1' });
});

it('the header "+" button opens the add-rule sheet (WHIT-711)', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  await fireEvent.press(screen.getByLabelText('Add rule'));
  expect(currentSheet()).toEqual({ mode: 'addrule' });
});

it('typing in the search box filters rows and hides the emptied group', async () => {
  server.seed('/rules', TWO_RULES);
  await renderWithApp(<Rules />);
  await search('netflix');
  expect(screen.getByText('NETFLIX')).toBeTruthy();
  expect(screen.getByText('Subscriptions')).toBeTruthy();
  // The coffee group and its rule are gone.
  expect(screen.queryByText('STARBUCKS')).toBeNull();
  expect(screen.queryByText('Cafes & Coffee')).toBeNull();
});

it('search matches a category name, keeping a rule whose pattern does not match', async () => {
  server.seed('/rules', TWO_RULES);
  await renderWithApp(<Rules />);
  await search('coffee');
  // STARBUCKS's pattern has no "coffee", but its category "Cafes & Coffee" does.
  expect(screen.getByText('STARBUCKS')).toBeTruthy();
  expect(screen.getByText('Cafes & Coffee')).toBeTruthy();
  expect(screen.queryByText('NETFLIX')).toBeNull();
});

// The debounce TIMING contract is owned by useDebouncedValue.screen.test.tsx (a robust
// fail-on-revert guard). A screen-level "still shown at 249ms" assertion is unreliable here:
// under fake timers the SectionList batches its own cell updates, so a row's removal can lag
// a tick regardless of the debounce — the screen can't distinguish the two. The filter tests
// above (type → settle → filtered) cover the wiring; the hook test covers the delay.

it('degrades gracefully when the taxonomy is cold: rules list under Uncategorized and stay actionable', async () => {
  server.fail('/categories', 500); // categories outage
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  expect(screen.getByText('Uncategorised')).toBeTruthy();
  expect(screen.getByText('NETFLIX')).toBeTruthy();
  // still editable + deletable
  await fireEvent.press(screen.getByTestId('edit-rule-e1'));
  expect(currentSheet()).toEqual({ mode: 'addrule', ruleId: 'e1' });
  await deleteRule('e1');
  expect(screen.queryByText('NETFLIX')).toBeNull();
});

// WHIT-753 QA [A1] — the shared router fake runs the screen's focus refresh (the old no-op
// useFocusEffect never did). A later focus on stale rules must re-read /rules. Fail-on-revert:
// drop the useFocusEffect line from src/screens/RulesView.tsx and no second read is sent.
it('[A1] a later focus re-reads the rules once they are stale', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  expect(rulesReads()).toHaveLength(1);
  await refreshInAct(() => queryClient.invalidateQueries({ queryKey: rulesKey, refetchType: 'none' }));

  await refreshInAct(() => fireFocus());
  await settleQueries();

  expect(rulesReads()).toHaveLength(2);
});

// [A5] (P0) ABU-144: pulling down re-reads the rules, so one added elsewhere appears.
it('pulling down reloads the rules, showing one added elsewhere', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(<Rules />);
  expect(screen.queryByText('STARBUCKS')).toBeNull();

  server.seed('/rules', TWO_RULES);
  await pullAndSettle();
  await flush();
  expect(screen.getByText('STARBUCKS')).toBeTruthy();
});

// [A1] ABU-119: on the Duo held sideways, the pinned search box pads its sides by the left/right
// safe-area insets on top of 18.
it('pads the search box by the side safe-area insets (ABU-119)', async () => {
  server.seed('/rules', [NETFLIX]);
  await renderWithApp(withInsets(DUO_SIDEWAYS_INSETS, <Rules />));
  const sides = (style: { paddingLeft?: unknown; paddingRight?: unknown }) => ({ left: style.paddingLeft, right: style.paddingRight });
  // The pinned search wrap is one of the field's ancestors.
  const ancestorSides = [];
  for (let node = screen.getByLabelText('Search rules').parent; node; node = node.parent) ancestorSides.push(sides(styleOf(node)));
  expect(ancestorSides).toContainEqual({ left: 62, right: 77 });
});
