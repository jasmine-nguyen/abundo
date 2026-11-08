// WHIT-181 — the login screen's set-a-password step. A sign-in returning the
// NEW_PASSWORD_REQUIRED challenge flips the screen into the new-password form;
// mismatched confirms error without calling the SDK; matching confirms call
// completeNewPassword and enter the app; "back to sign in" returns to the form.
// ../../src/auth + expo-router mocked.
import { it, expect, jest, beforeEach } from '@jest/globals';
import { routerSpies, resetRouter } from './support/routerMock';
import React from 'react';
import { render, fireEvent, waitFor, type RenderResult } from '@testing-library/react-native';

jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());

const mockSignInWithPassword = jest.fn<(e: string, p: string) => Promise<unknown>>();
const mockSignInWithGoogle = jest.fn<() => Promise<import('../auth').OAuthSignInResult>>();
const mockCompleteNewPassword = jest.fn<(p: string) => Promise<unknown>>();
jest.mock('../../src/auth', () => ({
  signInWithPassword: (...a: unknown[]) => mockSignInWithPassword(...(a as [string, string])),
  signInWithGoogle: () => mockSignInWithGoogle(),
  completeNewPassword: (...a: unknown[]) => mockCompleteNewPassword(...(a as [string])),
}));

import Login from '../../app/index';

// Sign in and land on the challenge → the new-password form is shown.
async function reachNewPasswordForm(api: RenderResult) {
  mockSignInWithPassword.mockResolvedValue({ ok: false, challenge: 'NEW_PASSWORD_REQUIRED' });
  await fireEvent.changeText(api.getByTestId('login-email'), 'me@x.com');
  await fireEvent.changeText(api.getByTestId('login-password'), 'Temp#123');
  await fireEvent.press(api.getByTestId('login-submit'));
  await waitFor(() => expect(api.getByTestId('newpass-form')).toBeTruthy());
}

beforeEach(() => {
  resetRouter();
  mockSignInWithPassword.mockReset();
  mockSignInWithGoogle.mockReset();
  mockCompleteNewPassword.mockReset();
});

it('mismatched passwords show an error and do NOT call completeNewPassword', async () => {
  const api = await render(<Login />);
  await reachNewPasswordForm(api);
  await fireEvent.changeText(api.getByTestId('newpass-new'), 'Str0ng#Pass');
  await fireEvent.changeText(api.getByTestId('newpass-confirm'), 'different');
  await fireEvent.press(api.getByTestId('newpass-submit'));
  expect(await api.findByText(/don.t match/i)).toBeTruthy();
  expect(mockCompleteNewPassword).not.toHaveBeenCalled();
  expect(routerSpies.replace).not.toHaveBeenCalled();
});

// [A4] "← Back to sign in" leaves the set-password step.
it('Back to sign in returns to the sign-in form without setting a password', async () => {
  const api = await render(<Login />);
  await reachNewPasswordForm(api);
  await fireEvent.press(api.getByTestId('newpass-back'));
  expect(api.getByTestId('signin-form')).toBeTruthy();
  expect(mockCompleteNewPassword).not.toHaveBeenCalled();
});

it('matching passwords call completeNewPassword and enter the app on success', async () => {
  mockCompleteNewPassword.mockResolvedValue({ ok: true });
  const api = await render(<Login />);
  await reachNewPasswordForm(api);
  await fireEvent.changeText(api.getByTestId('newpass-new'), 'Str0ng#Pass');
  await fireEvent.changeText(api.getByTestId('newpass-confirm'), 'Str0ng#Pass');
  await fireEvent.press(api.getByTestId('newpass-submit'));
  await waitFor(() => expect(mockCompleteNewPassword).toHaveBeenCalledWith('Str0ng#Pass'));
  await waitFor(() => expect(routerSpies.replace).toHaveBeenCalledWith('/(tabs)/budgets'));
});

it('a completeNewPassword error stays on the form (e.g. weak password), no navigation', async () => {
  mockCompleteNewPassword.mockResolvedValue({ ok: false, error: "That password doesn't meet the requirements. Try a stronger one." });
  const api = await render(<Login />);
  await reachNewPasswordForm(api);
  await fireEvent.changeText(api.getByTestId('newpass-new'), 'weak');
  await fireEvent.changeText(api.getByTestId('newpass-confirm'), 'weak');
  await fireEvent.press(api.getByTestId('newpass-submit'));
  expect(await api.findByText(/requirements/i)).toBeTruthy();
  expect(api.getByTestId('newpass-form')).toBeTruthy(); // still on the set-password step
  expect(routerSpies.replace).not.toHaveBeenCalled();
});
