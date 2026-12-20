// ABU-141 — leaving a form with unsaved edits asks "Discard changes?" first. Drawn in a real
// expo-router stack (renderRouter), so the guard meets the real navigation it has to block.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import React, { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { renderRouter, fireEvent, screen, act } from 'expo-router/testing-library';
import { installFakeServer } from './support/fakeServer';
import { useTestQueryClient, settle } from './support/renderWithQueries';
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
