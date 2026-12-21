// WHIT-786 — shared setup for the suites that test src/auth.ts itself: the saved-login key names,
// the clock, a fresh-module loader, a fake Cognito session, and builders for the native-module
// mocks (keychain, Hosted UI, Cognito SDK), plus the Cognito env vars and a fake global fetch
// (setCognitoEnv / clearCognitoEnv / stubFetch). Usage in a suite:
//
//   const mockKeychain = keychainSpies();
//   jest.mock('expo-secure-store', () => require('./support/authModule').secureStoreMock(mockKeychain));
//   import { REFRESH_KEY, keychainSpies, loadAuth, nowSec } from './support/authModule';
//
// Stateless on purpose: these suites call jest.resetModules() before each test, which reloads
// this file too, so every spy lives as a top-level `mock*` jest.fn in the suite and is passed in.
import { jest } from '@jest/globals';

export const REFRESH_KEY = 'abundo.cognito.refreshToken';
export const SENTINEL_KEY = 'abundo.cognito.hasSession';
export const METHOD_KEY = 'abundo.cognito.authMethod';
export const SRP_METHOD = 'srp';
export const HOSTED_UI_DOMAIN = 'https://abundo-auth.auth.ap-southeast-2.amazoncognito.com';
export const USER_POOL_ID = 'ap-southeast-2_pool123';

/** Always sets the app client id; the Hosted UI domain and user pool are opt-in per suite. */
export function setCognitoEnv({ hostedUi = false, userPool = false } = {}) {
  process.env.EXPO_PUBLIC_COGNITO_APP_CLIENT_ID = 'client123';
  if (hostedUi) process.env.EXPO_PUBLIC_COGNITO_HOSTED_UI_DOMAIN = HOSTED_UI_DOMAIN;
  if (userPool) process.env.EXPO_PUBLIC_COGNITO_USER_POOL_ID = USER_POOL_ID;
}

export function clearCognitoEnv() {
  delete process.env.EXPO_PUBLIC_COGNITO_APP_CLIENT_ID;
  delete process.env.EXPO_PUBLIC_COGNITO_HOSTED_UI_DOMAIN;
  delete process.env.EXPO_PUBLIC_COGNITO_USER_POOL_ID;
}

export { stubFetch } from './fetchStub';

export const nowSec = (): number => Math.floor(Date.now() / 1000);

// A fresh src/auth each call, so its in-memory session/status singletons don't leak between tests.
// eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
export const loadAuth = (): typeof import('../../auth') => require('../../auth');

/** The error expo-auth-session's refreshAsync throws when Cognito revokes the refresh token. */
export const invalidGrantError = (): Error => Object.assign(new Error('invalid_grant'), { code: 'invalid_grant' });

/** A stand-in CognitoUserSession with the getters seatCognitoSession reads. */
export function fakeSession(
  idJwt = 'IDTOK',
  accessJwt = 'AC',
  claims: unknown = { iat: nowSec(), exp: nowSec() + 3600 },
  refresh = 'R',
) {
  return {
    getIdToken: () => ({ getJwtToken: () => idJwt, decodePayload: () => claims }),
    getAccessToken: () => ({ getJwtToken: () => accessJwt }),
    getRefreshToken: () => ({ getToken: () => refresh }),
  };
}

type SecureStoreFakes = {
  getItem?: (key: string, opts?: unknown) => Promise<string | null>;
  setItem?: (key: string, value: string, opts?: unknown) => Promise<void>;
  deleteItem?: (key: string, opts?: unknown) => Promise<void>;
  canUseBiometric?: () => boolean;
};

export function secureStoreMock({
  getItem = async () => null,
  setItem = async () => {},
  deleteItem = async () => {},
  canUseBiometric = () => false,
}: SecureStoreFakes = {}) {
  return {
    getItemAsync: getItem,
    setItemAsync: setItem,
    deleteItemAsync: deleteItem,
    canUseBiometricAuthentication: canUseBiometric,
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  };
}

/** Keychain spies with secureStoreMock's defaults. Hold the result in a top-level `mock*` const. */
export function keychainSpies() {
  return {
    getItem: jest.fn<(key: string, opts?: unknown) => Promise<string | null>>(async () => null),
    setItem: jest.fn<(key: string, value: string, opts?: unknown) => Promise<void>>(async () => {}),
    deleteItem: jest.fn<(key: string, opts?: unknown) => Promise<void>>(async () => {}),
    canUseBiometric: jest.fn<() => boolean>(() => false),
  };
}

/** The Hosted UI's sign-in prompt, code exchange, token refresh and revoke, for authSessionMock. */
export function hostedUiSpies() {
  return {
    promptAsync: jest.fn<() => Promise<unknown>>(),
    exchange: jest.fn<(...a: unknown[]) => Promise<unknown>>(),
    refresh: jest.fn<(...a: unknown[]) => Promise<unknown>>(),
    revoke: jest.fn<(...a: unknown[]) => Promise<unknown>>(),
  };
}

/** Resets the keychain spies to their defaults and wipes every other spy set passed in. */
export function resetAuthSpies(
  keychain: ReturnType<typeof keychainSpies>,
  ...others: Record<string, ReturnType<typeof jest.fn>>[]
) {
  keychain.getItem.mockReset().mockResolvedValue(null);
  keychain.setItem.mockReset().mockResolvedValue(undefined);
  keychain.deleteItem.mockReset().mockResolvedValue(undefined);
  keychain.canUseBiometric.mockReset().mockReturnValue(false);
  for (const spies of others) for (const spy of Object.values(spies)) spy.mockReset();
}

/** The Cognito RevokeToken requests a stubFetch spy received (the native-password sign-out revoke). */
export function revokeTokenCalls(fetch: { mock: { calls: [string, RequestInit?][] } }) {
  return fetch.mock.calls.filter(
    ([, init]) =>
      (init?.headers as Record<string, string> | undefined)?.['x-amz-target'] ===
      'AWSCognitoIdentityProviderService.RevokeToken',
  );
}

/** The calls a keychain spy received for one key. */
export function callsFor<A extends [string, ...unknown[]]>(spy: { mock: { calls: A[] } }, key: string): A[] {
  return spy.mock.calls.filter((c) => c[0] === key);
}

/** A keychain backed by the suite's own Map, so tests can seed and inspect it directly. */
export function memorySecureStoreMock(store: Map<string, string>) {
  return secureStoreMock({
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => {
      store.set(key, value);
    },
    deleteItem: async (key) => {
      store.delete(key);
    },
  });
}

type AuthSessionFakes = {
  promptAsync?: () => Promise<unknown>;
  exchange?: (...a: unknown[]) => unknown;
  refresh?: (...a: unknown[]) => unknown;
  revoke?: (...a: unknown[]) => unknown;
  onAuthRequest?: (cfg: unknown) => void;
  overrides?: Record<string, unknown>;
};

export function authSessionMock({
  promptAsync,
  exchange = jest.fn(),
  refresh = jest.fn(),
  revoke = jest.fn(async () => true),
  onAuthRequest,
  overrides,
}: AuthSessionFakes = {}) {
  return {
    makeRedirectUri: () => 'acme://oauthredirect',
    ResponseType: { Code: 'code' },
    AuthRequest: class {
      codeVerifier = 'verifier';
      promptAsync = promptAsync;
      constructor(cfg: unknown) {
        onAuthRequest?.(cfg);
      }
    },
    exchangeCodeAsync: exchange,
    refreshAsync: refresh,
    revokeAsync: revoke,
    ...overrides,
  };
}

type CognitoFakes = {
  authenticateUser: (details: unknown, callbacks: Record<string, (arg?: unknown) => void>) => void;
  completeNewPasswordChallenge?: (
    password: string,
    attributes: unknown,
    callbacks: Record<string, (arg?: unknown) => void>,
  ) => void;
  onAuthDetails?: (cfg: unknown) => void;
  decodePayload?: () => Record<string, string | undefined>;
};

export function cognitoMock({
  authenticateUser,
  completeNewPasswordChallenge,
  onAuthDetails,
  decodePayload,
}: CognitoFakes) {
  const sdk: Record<string, unknown> = {
    CognitoUserPool: class {},
    AuthenticationDetails: class {
      constructor(cfg: unknown) {
        onAuthDetails?.(cfg);
      }
    },
    CognitoUser: class {
      authenticateUser = authenticateUser;
      completeNewPasswordChallenge = completeNewPasswordChallenge;
    },
  };
  if (!decodePayload) return sdk;
  // getCurrentUser decodes the raw id token through this.
  sdk.CognitoIdToken = class {
    decodePayload = decodePayload;
  };
  return sdk;
}
