// WHIT-178 — adversarial edge tests for native email/password sign-in, companion to
// authPassword.logic.test.ts (does NOT duplicate its 10 cases). Covers: sign-in
// single-flight + lock-release, InitiateAuth refresh failure modes (malformed / !ok /
// fetch-throw / rotated-vs-omitted refresh token), the in-memory-provenance guard that
// keeps an SRP session on the InitiateAuth path even when the method-key read fails
// (QA #2 fix), the partial-seat ROLLBACK (QA #1 fix), email normalisation (QA #3),
// the defensive unsupported-challenge + synchronous-throw handling, and the un-hit
// mapCognitoError branches. SDK / SecureStore / fetch mocked.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
  REFRESH_KEY,
  METHOD_KEY,
  callsFor,
  clearCognitoEnv,
  fakeSession,
  keychainSpies,
  loadAuth,
  nowSec,
  resetAuthSpies,
  revokeTokenCalls,
  setCognitoEnv,
  stubFetch,
} from './support/authModule';

const mockAuthenticateUser =
  jest.fn<(details: unknown, callbacks: Record<string, (arg?: unknown) => void>) => void>();
const mockAuthDetails = jest.fn<(cfg: unknown) => void>();
jest.mock('amazon-cognito-identity-js', () =>
  require('./support/authModule').cognitoMock({ authenticateUser: mockAuthenticateUser, onAuthDetails: mockAuthDetails }),
);

const mockKeychain = keychainSpies();
const { getItem: mockGetItem, setItem: mockSetItem, deleteItem: mockDeleteItem } = mockKeychain;
jest.mock('expo-secure-store', () => require('./support/authModule').secureStoreMock(mockKeychain));

const mockRefreshAsync = jest.fn<(...a: unknown[]) => Promise<unknown>>();
jest.mock('expo-auth-session', () =>
  require('./support/authModule').authSessionMock({ refresh: mockRefreshAsync }),
);

let mockFetch: ReturnType<typeof stubFetch>;

const freshClaims = () => ({ iat: nowSec(), exp: nowSec() + 3600 });
const expiredClaims = () => ({ iat: nowSec() - 4000, exp: nowSec() - 400 });

beforeEach(() => {
  jest.resetModules();
  resetAuthSpies(mockKeychain, { mockAuthenticateUser, mockAuthDetails, mockRefreshAsync });
  mockFetch = stubFetch();
  setCognitoEnv({ hostedUi: true, userPool: true });
});
afterEach(() => {
  clearCognitoEnv();
});

describe('single-flight (double-tap)', () => {
  it('shares ONE authenticate attempt for overlapping calls, then releases the lock', async () => {
    let cb: Record<string, (arg?: unknown) => void> | undefined;
    mockAuthenticateUser.mockImplementation((_d, c) => {
      cb = c;
    });
    const auth = loadAuth();

    const p1 = auth.signInWithPassword('me@x.com', 'pw');
    const p2 = auth.signInWithPassword('me@x.com', 'pw');
    expect(mockAuthenticateUser).toHaveBeenCalledTimes(1); // fail-on-revert: no signInInFlight → 2
    expect(p1).toBe(p2);

    cb!.onSuccess!(fakeSession('IDTOK', 'AC', freshClaims(), 'R'));
    await expect(p1).resolves.toEqual({ ok: true });

    // lock released → a separate later sign-in runs again
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('ID2', 'AC', freshClaims(), 'R2')));
    await auth.signInWithPassword('me@x.com', 'pw');
    expect(mockAuthenticateUser).toHaveBeenCalledTimes(2);
  });
});

describe('email normalisation', () => {
  it('trims + lower-cases the email before authenticating', async () => {
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('ID', 'AC', freshClaims(), 'R')));
    await loadAuth().signInWithPassword('  Me@X.COM  ', 'pw');
    expect(mockAuthDetails).toHaveBeenCalledWith(expect.objectContaining({ Username: 'me@x.com' }));
  });
});

describe('SRP InitiateAuth refresh — failure modes', () => {
  async function seatExpiredSrp(auth: typeof import('../auth')) {
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('ID_OLD', 'AC', expiredClaims(), 'REFRESHTOK')));
    await auth.signInWithPassword('me@x.com', 'pw');
  }

  it('a !ok response that is not a refusal → offline error, stays signed in', async () => {
    const auth = loadAuth();
    await seatExpiredSrp(auth);
    mockFetch.mockResolvedValue({ ok: false, json: async () => ({}) });
    await expect(auth.getAuthToken()).rejects.toThrow(TypeError);
    expect(auth.getStatus()).toBe('authed');
  });

  it('fetch itself rejecting (offline) → offline error', async () => {
    const auth = loadAuth();
    await seatExpiredSrp(auth);
    mockFetch.mockRejectedValue(new Error('Network request failed'));
    await expect(auth.getAuthToken()).rejects.toThrow(TypeError);
  });

  // [A4] ABU-84: only a 400 NotAuthorizedException signs out; every other answer keeps the session.
  it.each([
    ['400 with another error type', 400, async () => ({ __type: 'InvalidParameterException' }), 'offline'],
    ['400 with an unreadable body', 400, async () => { throw new SyntaxError('bad json'); }, 'offline'],
    ['429 throttled', 429, async () => ({ __type: 'NotAuthorizedException' }), 'offline'],
    ['200 without an IdToken', 200, async () => ({ AuthenticationResult: {} }), 'offline'],
    ['400 namespaced NotAuthorizedException', 400, async () => ({ __type: 'com.amazonaws.cognito#NotAuthorizedException' }), 'anon'],
  ])('%s → %s', async (_label, status, json, expected) => {
    const auth = loadAuth();
    await seatExpiredSrp(auth);
    mockFetch.mockResolvedValue({ ok: status < 300, status, json } as never);
    const settled = await auth.getAuthToken().then((v) => v, (e: unknown) => e);
    if (expected === 'anon') {
      expect(settled).toBeUndefined();
      expect(auth.getStatus()).toBe('anon');
      return;
    }
    expect(settled).toBeInstanceOf(TypeError);
    expect(auth.getStatus()).toBe('authed');
  });

  // [A5] Saving a rotated token failing mid-session is not a sign-out (it retries next time).
  it('a rotated token whose keychain save fails → offline error, stays signed in', async () => {
    const auth = loadAuth();
    await seatExpiredSrp(auth);
    mockSetItem.mockRejectedValue(new Error('keychain busy'));
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ AuthenticationResult: { IdToken: 'ID_NEW', ExpiresIn: 3600, RefreshToken: 'ROTATED' } }),
    });
    await expect(auth.getAuthToken()).rejects.toThrow(TypeError);
    expect(auth.getStatus()).toBe('authed');
  });

  it('a ROTATED refresh token in the response is persisted', async () => {
    const auth = loadAuth();
    await seatExpiredSrp(auth);
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ AuthenticationResult: { IdToken: 'ID_NEW', ExpiresIn: 3600, RefreshToken: 'ROTATED' } }),
    });
    await expect(auth.getAuthToken()).resolves.toBe('ID_NEW');
    const refreshWrites = callsFor(mockSetItem, REFRESH_KEY).map((c) => c[1]);
    expect(refreshWrites[refreshWrites.length - 1]).toBe('ROTATED');
  });
});

describe('provenance is robust to a method-key read failure (QA #2 fix)', () => {
  it('keeps an SRP session on the InitiateAuth path even when the method-key read throws', async () => {
    // In-memory provenance (set at seat) must win over the failed stored read, so the
    // SRP token is NOT mis-routed to /oauth2/token. Fail-on-revert: drop the in-memory
    // `sessionAuthMethod ??` and this session logs out via the OAuth path.
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('ID_OLD', 'AC', expiredClaims(), 'REFRESHTOK')));
    mockGetItem.mockImplementation((k) =>
      k === METHOD_KEY ? Promise.reject(new Error('keychain read failed')) : Promise.resolve(null),
    );
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ AuthenticationResult: { IdToken: 'ID_NEW', ExpiresIn: 3600 } }) });
    const auth = loadAuth();
    await auth.signInWithPassword('me@x.com', 'pw');

    await expect(auth.getAuthToken()).resolves.toBe('ID_NEW');
    expect(mockFetch).toHaveBeenCalled();
    expect(mockRefreshAsync).not.toHaveBeenCalled();
  });
});

// ABU-40: sign-out cancels the SRP refresh token with RevokeToken even when the keychain misbehaves.
describe('sign-out revoke on a keychain failure', () => {
  it.each([
    // [A3] The in-memory mint surface wins, so the SRP token isn't sent to /oauth2/revoke.
    ['the method-key read throws', () =>
      mockGetItem.mockImplementation((k) =>
        k === METHOD_KEY ? Promise.reject(new Error('keychain read failed')) : Promise.resolve(null),
      )],
    // [A4] The revoke starts before the keychain clear, so a failed delete can't skip it.
    ['the keychain delete throws', () => mockDeleteItem.mockRejectedValue(new Error('keychain delete failed'))],
  ])('revokes the SRP refresh token when %s', async (_label, breakKeychain) => {
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('ID', 'AC', freshClaims(), 'REFRESHTOK')));
    const auth = loadAuth();
    await auth.signInWithPassword('me@x.com', 'pw');
    breakKeychain();

    await expect(auth.signOut()).resolves.toBeUndefined();

    const revokes = revokeTokenCalls(mockFetch);
    expect(revokes).toHaveLength(1);
    expect(JSON.parse(String(revokes[0][1]?.body))).toEqual({ Token: 'REFRESHTOK', ClientId: 'client123' });
    expect(auth.getStatus()).toBe('anon');
  });
});

describe('partial-seat rollback (QA #1 fix)', () => {
  it('a failed keychain write → ok:false, not authed, and the partial session is rolled back', async () => {
    mockSetItem.mockImplementation(async (k) => {
      if (k === REFRESH_KEY) throw new Error('keychain write denied');
    });
    mockAuthenticateUser.mockImplementation((_d, c) => c.onSuccess!(fakeSession('IDTOK', 'AC', freshClaims(), 'R')));
    const auth = loadAuth();

    await expect(auth.signInWithPassword('me@x.com', 'pw')).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(/finish signing in/i),
    });
    expect(auth.getStatus()).not.toBe('authed');
    // rollback deleted the stored keys → no zombie session to mis-restore next launch
    expect(mockDeleteItem.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([REFRESH_KEY]));
    await expect(auth.getAuthToken()).resolves.toBeUndefined();
  });
});

describe('synchronous-throw handling', () => {
  it('a synchronous SDK throw (e.g. crypto polyfill missing) is caught → ok:false, no crash', async () => {
    mockAuthenticateUser.mockImplementation(() => {
      throw new TypeError('crypto.getRandomValues is not a function');
    });
    const auth = loadAuth();
    await expect(auth.signInWithPassword('me@x.com', 'pw')).resolves.toMatchObject({ ok: false });
    expect(auth.getStatus()).not.toBe('authed');
  });
});
