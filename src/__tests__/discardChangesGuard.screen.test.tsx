// ABU-141 — leaving a form with unsaved edits asks "Discard changes?" first. Drawn in a real
// expo-router stack (renderRouter), so the guard meets the real navigation it has to block.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import React, { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { renderRouter, fireEvent, screen, act } from 'expo-router/testing-library';
import { installFakeServer } from './support/fakeServer';
import { useTestQueryClient, settle, refreshInAct } from './support/renderWithQueries';
import { COFFEE_RECORD, LATTE } from './support/categories';
import { queryClient } from '../queryClient';
import { WithApp } from './support/renderWithApp';
import { resetAuth, setAuthStatus } from './support/authMock';
import { spyOnAlert, pressAlertButton } from './support/alertSpy';
import { useIsAuthed } from '../queries';
import type { GoalRecord } from '../api';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('expo', () => require('./support/expoNativeMock').expoNativeMockModule());
jest.mock('expo-modules-core', () => require('./support/expoNativeMock').expoNativeMockModule(), { virtual: true });

import { useDiscardChangesGuard } from '../hooks/useDiscardChangesGuard';
import GoalEdit from '../../app/goal/edit';
import Loan from '../../app/loan';
import CategoryEdit from '../../app/category/edit';
import MilestoneEdit from '../../app/milestone/edit';

const server = installFakeServer();
useTestQueryClient();
const alerts = spyOnAlert();

beforeEach(() => resetAuth());

// A minimal form: "Edit" makes it dirty, "Save" leaves the way a screen does after a good save,
// and signing out redirects to the index the way AuthGate does.
function Form() {
  const router = useRouter();
  const [dirty, setDirty] = useState(false);
  const allowLeave = useDiscardChangesGuard(dirty);
  if (!useIsAuthed()) return <Redirect href="/" />;
  return (
    <>
      <Text>Form screen</Text>
      <Pressable onPress={() => setDirty(true)}><Text>Edit</Text></Pressable>
      <Pressable onPress={() => router.back()}><Text>Back</Text></Pressable>
      <Pressable onPress={() => { allowLeave(); router.back(); }}><Text>Save</Text></Pressable>
    </>
  );
}

function Index() {
  const router = useRouter();
  return (
    <>
      <Text>Index screen</Text>
      <Pressable onPress={() => router.push('/form')}><Text>Open form</Text></Pressable>
    </>
  );
}

async function openDirtyForm() {
  await fireEvent.press(screen.getByText('Open form'));
  expect(screen.getByText('Form screen')).toBeTruthy();
  await fireEvent.press(screen.getByText('Edit'));
}

describe('leaving a form with unsaved edits', () => {
  it('asks first, leaves on Discard or after a save, and never blocks a sign-out', async () => {
    const { getPathname } = await renderRouter({ index: Index, form: Form }, { initialUrl: '/', wrapper: WithApp });

    // Back with edits: asks, and stays on the form.
    await openDirtyForm();
    await fireEvent.press(screen.getByText('Back'));
    expect(alerts.spy).toHaveBeenCalledTimes(1);
    expect(alerts.last().title).toBe('Discard changes?');
    expect(getPathname()).toBe('/form');

    // Discard leaves.
    await act(async () => { await pressAlertButton(alerts, 'Discard'); });
    expect(getPathname()).toBe('/');
    expect(screen.getByText('Index screen')).toBeTruthy();

    // A save leaves without asking.
    alerts.spy.mockClear();
    await openDirtyForm();
    await fireEvent.press(screen.getByText('Save'));
    expect(alerts.spy).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/');

    // Signing out with edits reaches the index without asking.
    await openDirtyForm();
    await act(async () => { setAuthStatus('anon'); });
    expect(alerts.spy).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/');
    expect(screen.getByText('Index screen')).toBeTruthy();
  });

  it('an untouched goal edit form, opened before its goal has loaded, leaves without asking', async () => {
    const goal: GoalRecord = {
      id: 'g1', name: 'Rainy day', icon: 'star', direction: 'grow',
      target_amount: 10000, target_date: '2027-12-31', baseline: null,
      account_id: null, manual_balance: 800, manual_as_of: '2026-01-15',
    };
    server.seed('/goals', [goal]);
    server.seed('/transactions', []);
    server.seed('/accounts/balances', []);
    const held = server.hold('/goals');

    const { getPathname } = await renderRouter(
      { index: () => <Text>Index screen</Text>, 'goal/edit': GoalEdit },
      { initialUrl: '/', wrapper: WithApp },
    );
    await act(async () => { const { router } = require('expo-router'); router.push('/goal/edit?id=g1'); });
    expect(getPathname()).toBe('/goal/edit');

    await act(async () => { held.release(); });
    await settle();
    expect(screen.getByDisplayValue('Rainy day')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Back'));

    expect(alerts.spy).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/');
    expect(screen.getByText('Index screen')).toBeTruthy();
  });
});

// One stack: an index and the form under test, opened by a push so Back has somewhere to go.
async function openFormRoute(route: string, Screen: React.ComponentType, href: string) {
  const view = await renderRouter({ index: () => <Text>Index screen</Text>, [route]: Screen }, { initialUrl: '/', wrapper: WithApp });
  await act(async () => { const { router } = require('expo-router'); router.push(href); });
  await settle();
  return view;
}

// [A2] [A3] Each guarded form: untouched, Back leaves silently; after one edit, Back asks and stays.
describe.each([
  {
    form: 'loan details', route: 'loan', Screen: Loan, href: '/loan', seed: undefined,
    edit: () => fireEvent.changeText(screen.getByPlaceholderText('e.g. 6.2'), '6.5'),
  },
  {
    // A legacy cross-bucket parent: the form drops it on open, which must not count as an edit.
    form: 'category edit', route: 'category/edit', Screen: CategoryEdit, href: '/category/edit?categoryId=latte',
    seed: () => server.seed('/categories', [COFFEE_RECORD, { id: LATTE.id, name: LATTE.name, icon: LATTE.icon, bucket: 'Living', parent: 'coffee' }]),
    edit: () => fireEvent.changeText(screen.getByDisplayValue('Lattes'), 'Flat whites'),
  },
  {
    form: 'new category', route: 'category/edit', Screen: CategoryEdit, href: '/category/edit', seed: undefined,
    edit: () => fireEvent.changeText(screen.getByPlaceholderText('e.g. Coffee runs'), 'Pets'),
  },
  {
    form: 'milestone plan', route: 'milestone/edit', Screen: MilestoneEdit, href: '/milestone/edit', seed: undefined,
    edit: () => fireEvent.changeText(screen.getByTestId('milestone-label-0'), 'Halfway'),
  },
  {
    form: 'new goal', route: 'goal/edit', Screen: GoalEdit, href: '/goal/edit',
    seed: () => { server.seed('/goals', []); server.seed('/transactions', []); server.seed('/accounts/balances', []); },
    edit: () => fireEvent.press(screen.getByTestId('goal-direction-paydown')),
  },
])('the $form form', ({ route, Screen, href, seed, edit }) => {
  it('untouched, Back leaves without asking', async () => {
    seed?.();
    const { getPathname } = await openFormRoute(route, Screen, href);
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(alerts.spy).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/');
  });

  it('after an edit, Back asks and stays', async () => {
    seed?.();
    const { getPathname } = await openFormRoute(route, Screen, href);
    await edit();
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(alerts.spy).toHaveBeenCalledTimes(1);
    expect(alerts.last().title).toBe('Discard changes?');
    expect(getPathname()).toBe(`/${route}`);
  });
});

// [A1] The last repayment pre-fills Scheduled repayment. When it only arrives on a later read
// (the first one failed), the untouched form must still leave without asking.
it('an untouched loan form leaves without asking after the last repayment arrives late', async () => {
  server.seed('/repayment', { amount: 1240, date: '2026-12-01', principal: 900, interest: 340 });
  server.once('GET', '/repayment', { status: 500 });
  const { getPathname } = await openFormRoute('loan', Loan, '/loan');
  expect(screen.getByPlaceholderText('e.g. 2500').props.value).toBe('');

  await refreshInAct(() => queryClient.refetchQueries({ queryKey: ['repayment'] }));
  await fireEvent.press(screen.getByLabelText('Back'));

  expect(alerts.spy).not.toHaveBeenCalled();
  expect(getPathname()).toBe('/');
});

// [A6] The goal and milestone forms fill once; a refetch that changes the saved data while the
// untouched form is open must not make it look edited.
describe.each([
  {
    form: 'goal edit', route: 'goal/edit', Screen: GoalEdit, href: '/goal/edit?id=g1', key: ['goals'],
    seed: (name: string) => {
      server.seed('/goals', [{
        id: 'g1', name, icon: 'star', direction: 'grow', target_amount: 10000, target_date: '2027-12-31',
        baseline: null, account_id: null, manual_balance: 800, manual_as_of: '2026-01-15',
      }]);
      server.seed('/transactions', []);
      server.seed('/accounts/balances', []);
    },
  },
  {
    form: 'milestone plan', route: 'milestone/edit', Screen: MilestoneEdit, href: '/milestone/edit', key: ['milestones'],
    seed: (label: string) => server.seed('/milestones', [{ id: 'm1', label, targetBalance: 500000, targetDate: '2028-06-30' }]),
  },
])('the untouched $form form', ({ route, Screen, href, key, seed }) => {
  it('leaves without asking after a refetch changes the saved data', async () => {
    seed('Before');
    const { getPathname } = await openFormRoute(route, Screen, href);
    expect(screen.getByDisplayValue('Before')).toBeTruthy();

    seed('After');
    await refreshInAct(() => queryClient.refetchQueries({ queryKey: key }));
    await fireEvent.press(screen.getByLabelText('Back'));

    expect(alerts.spy).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/');
  });
});
