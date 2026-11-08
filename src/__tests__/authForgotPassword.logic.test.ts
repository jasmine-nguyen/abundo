// WHIT-182 — requestPasswordReset / confirmPasswordReset. Cognito emails a code, then
// the code + a new password reset it (stateless; never seats a session). SDK mocked.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { clearCognitoEnv, loadAuth, setCognitoEnv } from './support/authModule';

const mockForgotPassword = jest.fn<(cb: Record<string, (arg?: unknown) => void>) => void>();
const mockConfirmPassword =
  jest.fn<(code: string, newPw: string, cb: Record<string, (arg?: unknown) => void>) => void>();
const mockUserCtor = jest.fn<(cfg: unknown) => void>();
jest.mock('amazon-cognito-identity-js', () => ({
  CognitoUserPool: class {},
  CognitoUser: class {
    constructor(cfg: unknown) {
      mockUserCtor(cfg);
    }
    forgotPassword = mockForgotPassword;
    confirmPassword = mockConfirmPassword;
  },
}));

beforeEach(() => {
  jest.resetModules();
  mockForgotPassword.mockReset();
  mockConfirmPassword.mockReset();
  mockUserCtor.mockReset();
  setCognitoEnv({ userPool: true });
});
afterEach(() => {
  clearCognitoEnv();
});

describe('requestPasswordReset', () => {
  it('resolves ok when the code is sent (inputVerificationCode)', async () => {
    mockForgotPassword.mockImplementation((cb) => cb.inputVerificationCode!());
    await expect(loadAuth().requestPasswordReset('Me@X.com')).resolves.toEqual({ ok: true });
    // email normalised (trim + lower-case) for the Cognito username
    expect(mockUserCtor).toHaveBeenCalledWith(expect.objectContaining({ Username: 'me@x.com' }));
  });
});

describe('confirmPasswordReset', () => {
  it('confirms with the trimmed code + new password → ok', async () => {
    mockConfirmPassword.mockImplementation((_code, _pw, cb) => cb.onSuccess!());
    await expect(loadAuth().confirmPasswordReset('me@x.com', ' 123456 ', 'Str0ng#Pass')).resolves.toEqual({ ok: true });
    expect(mockConfirmPassword).toHaveBeenCalledWith('123456', 'Str0ng#Pass', expect.anything());
  });

  // [A3] the confirm call uses the same Cognito username as the request call.
  it('normalises the email (trim + lower-case) for the Cognito username', async () => {
    mockConfirmPassword.mockImplementation((_code, _pw, cb) => cb.onSuccess!());
    await loadAuth().confirmPasswordReset('  Me@X.com ', '123456', 'Str0ng#Pass');
    expect(mockUserCtor).toHaveBeenCalledWith(expect.objectContaining({ Username: 'me@x.com' }));
  });

  it('maps a wrong code to a friendly error', async () => {
    mockConfirmPassword.mockImplementation((_c, _p, cb) => cb.onFailure!({ code: 'CodeMismatchException' }));
    await expect(loadAuth().confirmPasswordReset('me@x.com', '000000', 'Str0ng#Pass')).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(/code isn.t right/i),
    });
  });
});

const RESET_CALLS: [string, (email: string) => Promise<unknown>][] = [
  ['requestPasswordReset', (email) => loadAuth().requestPasswordReset(email)],
  ['confirmPasswordReset', (email) => loadAuth().confirmPasswordReset(email, '123456', 'Str0ng#Pass')],
];

// [A1] no user pool configured: a setup error, and no Cognito user is built.
it.each(RESET_CALLS)('%s without a user pool resolves the setup error', async (_name, call) => {
  clearCognitoEnv();
  setCognitoEnv();
  await expect(call('me@x.com')).resolves.toEqual({ ok: false, error: "Sign-in isn't set up. Check the app configuration." });
  expect(mockUserCtor).not.toHaveBeenCalled();
});

// [A2] both are documented as never throwing: an SDK constructor throw resolves an error.
it.each(RESET_CALLS)('%s resolves an error, never rejects, when the SDK throws', async (_name, call) => {
  mockUserCtor.mockImplementation(() => { throw new TypeError('crypto.getRandomValues is not a function'); });
  await expect(call('me@x.com')).resolves.toEqual({ ok: false, error: expect.any(String) });
});

// A blank email never reaches Cognito: both calls ask for the email first.
it.each(RESET_CALLS)('%s with a blank email resolves "Enter your email first." and builds no Cognito user', async (_name, call) => {
  const cognitoFailure = { code: 'InvalidParameterException' };
  mockForgotPassword.mockImplementation((cb) => cb.onFailure!(cognitoFailure));
  mockConfirmPassword.mockImplementation((_c, _p, cb) => cb.onFailure!(cognitoFailure));
  await expect(call('   ')).resolves.toEqual({ ok: false, error: 'Enter your email first.' });
  expect(mockUserCtor).not.toHaveBeenCalled();
});
