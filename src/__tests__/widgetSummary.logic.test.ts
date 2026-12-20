// ABU-138 — the Home Screen / Lock Screen widget's timeline, built from the Budgets tab's data.
import { describe, it, expect } from '@jest/globals';
import { buildWidgetTimeline } from '../widgets/widgetSummary';
import { makeState, cat, budget } from './factory';
import { COFFEE, DINING, GROCERIES, LATTE, SALARY, SAVINGS } from './support/categories';

const SHOPPING = cat({ id: 'shopping', name: 'Shopping', bucket: 'Lifestyle' });
const CATEGORIES = [COFFEE, LATTE, DINING, GROCERIES, SHOPPING, SALARY, SAVINGS];
const SALARY_BUDGET = budget({ id: 'salary', budget: 5000, posted: 1000, pending: 0 });
const SAVINGS_BUDGET = budget({ id: 'rainy', budget: 500, posted: 0, pending: 0 });

// Coffee 200 (180 spent, Lattes 50 inside it), Dining 100 (130 spent, over), Groceries 400 (100 spent),
// Shopping 100 (10 spent): left = 20 − 30 + 300 + 90 = 380. Salary and Savings stay out.
const FULL_BUDGETS = [
  budget({ id: 'coffee', budget: 200, posted: 150, pending: 30 }),
  budget({ id: 'latte', budget: 50, posted: 40, pending: 0 }),
  budget({ id: 'dining', budget: 100, posted: 130, pending: 0 }),
  budget({ id: 'groceries', budget: 400, posted: 100, pending: 0 }),
  budget({ id: 'shopping', budget: 100, posted: 10, pending: 0 }),
  SALARY_BUDGET,
  SAVINGS_BUDGET,
];

const NOW = new Date(2026, 11, 19, 15, 30);
const midnight = (day: number) => new Date(2026, 11, day, 0, 0, 0, 0);

function timeline(budgets: ReturnType<typeof budget>[], daysLeft = 4) {
  return buildWidgetTimeline(makeState({ categories: CATEGORIES, budgets, cycleLen: 14, daysLeft }), NOW);
}

describe('buildWidgetTimeline', () => {
  it.each([
    {
      name: 'under budget: the tab total and its top 3 top-level spending budgets',
      budgets: FULL_BUDGETS,
      expected: {
        state: 'ready', left: '$380', leftLabel: 'left', over: false,
        budgets: [
          // [A1] the widget draws "<left> over", so an over row's figure is unsigned like the tab's "$30 over".
          { name: 'Dining', spent: '$130', left: '$30', over: true, pct: 100 },
          { name: 'Cafes & Coffee', spent: '$180', left: '$20', over: false, pct: 90 },
          { name: 'Groceries', spent: '$100', left: '$300', over: false, pct: 25 },
        ],
      },
    },
    {
      name: 'over budget overall: a minus sign and "over"',
      budgets: [budget({ id: 'dining', budget: 100, posted: 130, pending: 0 }), SALARY_BUDGET],
      expected: { state: 'ready', left: '−⁠$30', leftLabel: 'over', over: true },
    },
    {
      name: 'no spending budgets: the empty state',
      budgets: [SALARY_BUDGET, SAVINGS_BUDGET],
      expected: { state: 'empty' },
    },
  ])('shows $name', ({ budgets, expected }) => {
    const [first] = timeline(budgets);
    expect(first.props).toMatchObject(expected);
    if ('budgets' in expected) expect(first.props.budgets).toHaveLength(3);
  });

  it.each([
    {
      daysLeft: 4,
      expected: [
        { date: NOW, state: 'ready', daysToPayday: 4 },
        { date: midnight(20), state: 'ready', daysToPayday: 3 },
        { date: midnight(21), state: 'ready', daysToPayday: 2 },
        { date: midnight(22), state: 'ready', daysToPayday: 1 },
        { date: midnight(23), state: 'stale' },
      ],
    },
    {
      daysLeft: 1,
      expected: [
        { date: NOW, state: 'ready', daysToPayday: 1 },
        { date: midnight(20), state: 'stale' },
      ],
    },
    { daysLeft: 0, expected: [{ date: NOW, state: 'stale' }] },
  ])('counts down to payday at local midnights, then goes stale ($daysLeft days left)', ({ daysLeft, expected }) => {
    const entries = timeline(FULL_BUDGETS, daysLeft);
    expect(entries.map((entry) => ({ date: entry.date.getTime(), state: entry.props.state }))).toEqual(
      expected.map((e) => ({ date: e.date.getTime(), state: e.state })),
    );
    expected.forEach((e, i) => {
      if ('daysToPayday' in e) expect(entries[i].props.daysToPayday).toBe(e.daysToPayday);
    });
  });
});
