// ABU-138: the Home Screen / Lock Screen widget's timeline, built from the Budgets tab's own maths.
// Pure: no React Native or native imports, so the logic tests load it directly.
import { budgetViews } from '../context';
import type { BudgetView, BudgetViewsInput } from '../context';
import { urgentFirst } from '../budgetOrder';
import { fmt, MINUS } from '../theme';
import { emptyWidgetProps } from './widgetProps';
import type { WidgetBudget, WidgetProps } from './widgetProps';

export interface WidgetTimelineEntry { date: Date; props: WidgetProps }

// Over from a cent over, matching the Budgets tab hero; the threshold only absorbs float dust.
function money(n: number): string {
  if (n < -0.005) return MINUS + fmt(n);
  return fmt(n);
}

function widgetBudget(row: BudgetView, spent: number, available: number): WidgetBudget {
  return {
    name: row.name,
    spent: fmt(spent),
    // Unsigned, like the tab's row: the widget's "left" / "over" label carries the direction.
    left: fmt(available - spent),
    pct: Math.round(row.postedPct + row.pendingPct),
    over: row.over,
  };
}

export function buildWidgetTimeline(input: BudgetViewsInput, now: Date): WidgetTimelineEntry[] {
  // On payday the cycle's figures are over: the widget asks for an app open instead.
  if (input.daysLeft <= 0) return [{ date: now, props: emptyWidgetProps('stale') }];

  const { rows, totRemain } = budgetViews(input);
  const budgetById = new Map(input.budgets.map((b) => [b.id, b]));
  const top = urgentFirst(rows)
    .filter((row) => row.section === 'spending' && row.depth === 0 && !row.untargeted)
    .slice(0, 3);

  let base = emptyWidgetProps('empty');
  if (top.length > 0) {
    const over = totRemain < -0.005;
    base = {
      ...base,
      state: 'ready',
      left: money(totRemain),
      leftLabel: over ? 'over' : 'left',
      over,
      budgets: top.map((row) => {
        const b = budgetById.get(row.id)!;
        return widgetBudget(row, b.posted + b.pending, b.available);
      }),
    };
  }

  const entries: WidgetTimelineEntry[] = [{ date: now, props: { ...base, daysToPayday: input.daysLeft } }];
  for (let i = 1; i < input.daysLeft; i++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    entries.push({ date, props: { ...base, daysToPayday: input.daysLeft - i } });
  }
  const payday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + input.daysLeft);
  entries.push({ date: payday, props: emptyWidgetProps('stale') });
  return entries;
}
