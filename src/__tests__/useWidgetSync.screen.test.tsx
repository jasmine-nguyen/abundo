// ABU-138 — the widget sync pushes the Budgets data to the iOS widget, and wipes it only on a real
// sign-out: a locked app (Face ID pending) or a session still loading leaves the last figures.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { WithQueries, useTestQueryClient } from './support/renderWithQueries';
import { installFakeServer } from './support/fakeServer';
import { seedBudgets } from './support/budgetsTab';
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
});
