// WHIT-188: the shared TanStack Query client for the app's server reads — the first
// piece of the data-loading redesign (see the WHIT-187 epic). A `makeQueryClient()`
// factory so each test spins a fresh, isolated cache; a module singleton
// (`queryClient`) mounted once in app/_layout.tsx for the running app.
import { QueryClient, type Query, type QueryFilters, type QueryKey, type Updater } from '@tanstack/react-query';

// Errors that mean "this session can't make authed reads" — retrying them just
// hammers a signed-out / locked / expired session. `request()` throws
// "Not signed in" (src/api.ts) before a session exists, and the API Gateway JWT
// authorizer answers a bad/expired token with 401/403. The `enabled` auth gate on
// each query already stops the first case; this is belt-and-braces for a token that
// expires mid-session.
function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message === 'Not signed in' || /\b40[13]\b/.test(message);
}

// A transient 5xx / network blip is retried a few times with exponential backoff so a
// read self-heals instead of stranding a "couldn't load" banner (the WHIT-185 bug).
const RETRY_LIMIT = 3;

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => !isAuthError(error) && failureCount < RETRY_LIMIT,
        staleTime: 45_000, // data stays "fresh" for 45s before a background revalidate
        // ABU-34: offline reads still fail and show "You look offline" instead of pausing, then
        // reload when the connection returns ('always' turns reconnect refetches off by default).
        networkMode: 'always',
        refetchOnReconnect: true,
      },
      mutations: { networkMode: 'always' },
    },
  });
}

// The app singleton — one cache for the whole session. Tests use makeQueryClient()
// (or their own client) so cases never share state.
export const queryClient = makeQueryClient();

// ABU-35: an edit's cache write must not be undone by a fetch that started before it. Pick the
// queries that held data BEFORE the write (a cold first load, even one the edit seeded, must still
// land), write, then cancel those still fetching: the cancel reverts to the manual write, so the
// edit stays. Invalidate them so the next focus/mount re-check reloads what the cancel dropped.
// A query an edit seeded mid first load stays cold for later writes (a rollback, the post-save
// swap) until that same first load ends: `coldFirstLoads` remembers the load's promise.
const coldFirstLoads = new WeakMap<Query, Promise<unknown>>();

function writeThenCancel(filters: QueryFilters, write: () => void): void {
  const queries = queryClient.getQueryCache().findAll(filters);
  const warm = queries.filter((query) =>
    query.state.data !== undefined && (!query.promise || coldFirstLoads.get(query) !== query.promise));
  for (const query of queries) {
    if (query.state.data === undefined && query.state.fetchStatus !== 'idle' && query.promise) {
      coldFirstLoads.set(query, query.promise);
    }
  }
  write();
  for (const query of warm) {
    if (query.state.fetchStatus === 'idle') continue;
    void query.cancel({ revert: true });
    query.invalidate();
  }
}

export function writeEdit<T>(queryKey: QueryKey, updater: Updater<T | undefined, T | undefined>): void {
  writeThenCancel({ queryKey, exact: true }, () => queryClient.setQueryData<T>(queryKey, updater));
}

export function writeEditToAll<T>(filters: QueryFilters, updater: Updater<T | undefined, T | undefined>): void {
  writeThenCancel(filters, () => queryClient.setQueriesData<T>(filters, updater));
}
