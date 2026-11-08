// The login screen's ../auth stand-in: just the two sign-in calls, as spies the tests drive.
// jest.mock('../../src/auth', () => require('./support/loginAuthMock').loginAuthMockModule())
import { jest } from '@jest/globals';
import type { OAuthSignInResult } from '../../auth';

export const signInWithPasswordMock = jest.fn<(email: string, password: string) => Promise<unknown>>();
export const signInWithGoogleMock = jest.fn<() => Promise<OAuthSignInResult>>();

export function loginAuthMockModule() {
  return {
    signInWithPassword: (email: string, password: string) => signInWithPasswordMock(email, password),
    signInWithGoogle: () => signInWithGoogleMock(),
  };
}

export function resetLoginAuth() {
  signInWithPasswordMock.mockReset();
  signInWithGoogleMock.mockReset();
}
