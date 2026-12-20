// ABU-138: keeps the iOS widgets in step with the Budgets tab. Pushes a fresh timeline whenever the
// data changes, and the signed-out state when the user signs out. iOS only; a no-op elsewhere.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useIsFetching } from '@tanstack/react-query';
import { getStatus, subscribe } from '../auth';
import { useBudgetsScreenData } from '../queries';
import { payCycleKey } from '../queryKeys';
import { buildWidgetTimeline } from '../widgets/widgetSummary';
import { signedOutWidgetProps } from '../widgets/widgetProps';
import type { Widget } from 'expo-widgets';
import type { WidgetProps } from '../widgets/widgetProps';

// Lazy, so Jest and web never load the native widget module.
function budgetWidget(): Widget<WidgetProps> {
  return require('../widgets/BudgetWidget').default;
}

export function useWidgetSync(): void {
  if (Platform.OS !== 'ios') return;
  const status = useSyncExternalStore(subscribe, getStatus);
  const data = useBudgetsScreenData();
  const payCycleFetching = useIsFetching({ queryKey: payCycleKey }) > 0;
  const lastPushed = useRef('');
  const { refetchStale } = data;

  // The app has no focus manager: reload stale data when it comes back to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') refetchStale();
    });
    return () => subscription.remove();
  }, [refetchStale]);

  useEffect(() => {
    // 'loading' and 'locked' leave the widget as it is: only a real sign-out wipes it.
    if (status === 'anon') {
      if (lastPushed.current === 'anon') return;
      lastPushed.current = 'anon';
      budgetWidget().updateSnapshot(signedOutWidgetProps());
      return;
    }
    if (status !== 'authed') return;
    // Never write from a failed or half-loaded read, so a bad fetch never blanks a good widget.
    if (!data.payCycleReady || data.isLoading || data.isError || payCycleFetching) return;
    const entries = buildWidgetTimeline(data, new Date());
    const key = JSON.stringify([data.daysLeft, entries.map((entry) => entry.props)]);
    if (key === lastPushed.current) return;
    lastPushed.current = key;
    budgetWidget().updateTimeline(entries);
  }, [status, data, payCycleFetching]);
}

export function WidgetSync() {
  useWidgetSync();
  return null;
}
