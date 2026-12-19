// ABU-138 — the widget sync pushes the Budgets data to the iOS widget, and wipes it only on a real
// sign-out: a locked app (Face ID pending) or a session still loading leaves the last figures.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { AppState } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { WithQueries, useTestQueryClient, settle } from './support/renderWithQueries';
import { installFakeServer } from './support/fakeServer';
import { seedBudgets } from './support/budgetsTab';
import { queryClient } from '../queryClient';
import { budgetsKey } from '../queryKeys';
import type { AuthStatus } from '../auth';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
import { resetAuth, setAuthStatus } from './support/authMock';

// The native widget module is the system boundary: record what the app hands it.
const mockUpdateTimeline = jest.fn();
const mockUpdateSnapshot = jest.fn();
jest.mock('../widgets/BudgetWidget', () => ({
  default: { updateTimeline: (...a: unknown[]) => mockUpdateTimeline(...a), updateSnapshot: (...a: unknown[]) => mockUpdateSnapshot(...a) },
}));

import { useWidgetSync } from '../hooks/useWidgetSync';

const server = installFakeServer();
useTestQueryClient();

beforeEach(() => {
  jest.clearAllMocks();
  resetAuth();
  seedBudgets(server);
});

const pushedLeft = () => mockUpdateTimeline.mock.calls.map(([entries]) => (entries as { props: { left: string } }[])[0].props.left);

describe('useWidgetSync', () => {
  it.each<{ status: AuthStatus; wiped: boolean }>([
    { status: 'anon', wiped: true },
    { status: 'locked', wiped: false },
    { status: 'loading', wiped: false },
  ])('pushes the budgets, then on $status wiped=$wiped', async ({ status, wiped }) => {
    await renderHook(() => useWidgetSync(), { wrapper: WithQueries });
    await waitFor(() => expect(mockUpdateTimeline).toHaveBeenCalled());
    const [entries] = mockUpdateTimeline.mock.calls[0] as [{ props: { state: string } }[]];
    expect(entries[0].props.state).toBe('ready');

    await act(() => setAuthStatus(status));

    if (wiped) expect(mockUpdateSnapshot).toHaveBeenCalledWith(expect.objectContaining({ state: 'signedOut' }));
    else expect(mockUpdateSnapshot).not.toHaveBeenCalled();
  });

  // [A2] a failed read never overwrites the widget (it would read "Add a budget" over good figures).
  it('pushes nothing when the budgets read fails', async () => {
    server.fail('/budgets', 500);
    await renderHook(() => useWidgetSync(), { wrapper: WithQueries });
    await waitFor(() => expect(server.sent('GET', '/budgets')).toHaveLength(1));
    await settle();
    expect(mockUpdateTimeline).not.toHaveBeenCalled();
  });

  describe('when the app comes back to the foreground', () => {
    let onAppState: (next: string) => void = () => undefined;
    const staleTime = () => queryClient.getDefaultOptions().queries?.staleTime;
    let savedStaleTime: ReturnType<typeof staleTime>;
    beforeEach(() => {
      // Every read is stale at once, as it is after the app sat in the background.
      savedStaleTime = staleTime();
      queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, staleTime: 0 } });
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
        onAppState = listener as unknown as (next: string) => void;
        return { remove: jest.fn() } as never;
      });
    });
    afterEach(() => {
      queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, staleTime: savedStaleTime } });
      jest.restoreAllMocks();
    });

    // [A3] resume reloads the data; unchanged figures aren't re-pushed, new ones wait for the pay cycle.
    it('reloads, skips an unchanged push, and pushes new figures only once the pay cycle is back', async () => {
      await renderHook(() => useWidgetSync(), { wrapper: WithQueries });
      await waitFor(() => expect(pushedLeft()).toEqual(['$50']));

      await act(() => onAppState('active'));
      await waitFor(() => expect(server.sent('GET', '/budgets')).toHaveLength(2));
      await settle();
      expect(pushedLeft()).toEqual(['$50']);

      server.seed('/budgets', { coffee: { target: 100, posted: 70, pending: 10 } });
      const payCycle = server.hold('/paycycle');
      await act(() => onAppState('active'));
      await waitFor(() => expect(server.sent('GET', '/budgets')).toHaveLength(3));
      await waitFor(() => expect(queryClient.isFetching({ queryKey: budgetsKey })).toBe(0));
      await act(() => undefined);
      expect(pushedLeft()).toEqual(['$50']);

      payCycle.release();
      await waitFor(() => expect(pushedLeft()).toEqual(['$50', '$20']));
    });
  });
});
