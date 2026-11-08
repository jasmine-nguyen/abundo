// Swap the global fetch for a jest.fn and return it, so a suite can script responses and read the calls.
import { jest } from '@jest/globals';

export const API_BASE = 'https://xlja6cpdbf.execute-api.ap-southeast-2.amazonaws.com';

export function okJson(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}

type FetchFake = (url: string, init?: RequestInit) => Promise<unknown>;

export function stubFetch(impl?: FetchFake) {
  const fetch = jest.fn<FetchFake>(impl);
  (globalThis as unknown as { fetch: unknown }).fetch = fetch;
  return fetch;
}
