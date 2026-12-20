// ABU-138: what the widget draws. Kept apart from widgetSummary.ts because the widget bundle loads
// this file, and it must not pull in the app's store: it imports the theme only.
import { C } from '../theme';

export interface WidgetBudget { name: string; spent: string; left: string; pct: number; over: boolean }

export interface WidgetProps {
  state: 'ready' | 'stale' | 'signedOut' | 'empty';
  left: string;
  leftLabel: string;
  over: boolean;
  daysToPayday: number;
  budgets: WidgetBudget[];
  // The widget body can't read the theme (the 'widget' directive), so the colours ride along.
  colors: { bg: string; card: string; text: string; dim: string; accent: string; good: string; bad: string };
}

const COLORS: WidgetProps['colors'] = {
  bg: C.bg, card: C.card, text: C.text, dim: C.textDim, accent: C.accent, good: C.good, bad: C.bad,
};

export function emptyWidgetProps(state: WidgetProps['state']): WidgetProps {
  return { state, left: '', leftLabel: '', over: false, daysToPayday: 0, budgets: [], colors: COLORS };
}

export function signedOutWidgetProps(): WidgetProps {
  return emptyWidgetProps('signedOut');
}
