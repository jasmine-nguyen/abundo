// Screen test: the Insights tab. WHIT-687: drawn over the fake server with the shared Insights kit,
// so the real screen data code (useInsightsScreenData / useGoalScreenData) builds the breakdown,
// earned, income sources and categories from server replies. Loading and error states come from
// held and failed replies. The AI-insights feature still reads the context store (`useAppContext`),
// which the kit stands in for with a slice a test can set.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { routerSpies, fireFocus, resetRouter } from './support/routerMock';
import { AccessibilityInfo } from 'react-native';
import { screen, fireEvent, within, waitFor } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { UNCATEGORIZED_KEY } from '../model';
import { CATEGORY_COLORS } from '../chartColors';
import { queryClient } from '../queryClient';
import { breakdownKey } from '../queryKeys';
import { installFakeServer } from './support/fakeServer';
import { refreshInAct, useTestQueryClient, settle, loaded } from './support/renderWithQueries';
import { resetAuth } from './support/authMock';
import {
  breakdownWire, seedInsights, renderInsights, drawInsights, redrawInsights, resetAi, setAi,
  refreshAiInsights, generateAiInsights,
} from './support/insightsScreen';
import { GROCERIES_RECORD } from './support/categories';
import { styleOf, sharedHost, xmlsIn, isWithin, expectStacked } from './support/layout';
import { pullAndSettle } from './support/pull';
import { pinToday } from './support/clock';
import { GLYPH, ICON } from '../icons';
import { C, tint } from '../theme';
import { HERO_BIG_MAX_SCALE, LARGE_TEXT_MAX_SCALE } from '../hooks/useLargeText';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('../hooks/useAiInsights', () => require('./support/insightsScreen').useAiInsightsMockModule());

// The focus callback runs once on mount; fireFocus() fires a later focus by hand. routerSpies.push
// is the spy the category-row drills call.
jest.mock('expo-router', () => require('./support/routerMock').routerMockModule());
let mockLarge = false;
jest.mock('../hooks/useLargeText', () =>
  require('./support/largeTextMock').largeTextMockModule(() => mockLarge));
let mockWide = false;
jest.mock('../hooks/useWideLayout', () =>
  require('./support/wideLayoutMock').wideLayoutMockModule(() => mockWide));

const server = installFakeServer();
useTestQueryClient();

type Spend = Record<string, { posted: number; pending: number }>;
const posted = (n: number) => ({ posted: n, pending: 0 });

const CATS = [
  { id: 'coffee', name: 'Cafes & Coffee', icon: 'coffee', bucket: 'Lifestyle' },
  { ...GROCERIES_RECORD },
];

const READY_LOAN_FACTS = { original: 600000, homeValue: 770000, lvr: 0.8, ratePct: 5.74, baseRepay: 3667, extra: 500 };
const TWO_ROWS = { coffee: { posted: 20, pending: 5 }, groceries: posted(80) };

function seedBreakdown(wire: Parameters<typeof breakdownWire>[0], categories: unknown[] = CATS) {
  seedInsights(server, { breakdown: breakdownWire(wire), categories });
}

const AI_READY = { summary: 'You are pacing well.', suggestions: ['Trim $20 from Coffee'], generated_at: 't', cycle_start: '2026-06-25', cached: false };

const breakdownReads = () => server.sentUnder('GET', '/breakdown').length;

async function showLastCycle() {
  await fireEvent.press(screen.getByTestId('insights-cycle-prev'));
  await loaded([...breakdownKey, 1]);
  await settle();
}

beforeEach(() => {
  mockLarge = false;
  mockWide = false;
  resetRouter();
  resetAuth();
  resetAi();
  seedBreakdown({});
});

// --- breakdown (WHIT-23 / WHIT-189) ------------------------------------------

// ABU-63 — at very large text a row stacks (amount below the name) and the hero total stays one capped line.
it('at very large text a spending row stacks and the hero total is capped to one line', async () => {
  mockLarge = true;
  seedBreakdown({ spend: TWO_ROWS });
  await renderInsights();
  const name = screen.getByText('Cafes & Coffee');
  const amount = screen.getByText('$25');
  expect(styleOf(sharedHost(name, amount)).flexDirection).not.toBe('row');
  const hero = screen.getByTestId('insights-hero-total');
  expect(hero.props.numberOfLines).toBe(1);
  expect(hero.props.maxFontSizeMultiplier).toBe(HERO_BIG_MAX_SCALE);
});

// [A4] ABU-63: a row's amount stays on one line and stops growing at the shared cap.
it('caps each row amount to one line at the shared large-text limit', async () => {
  seedBreakdown({ spend: TWO_ROWS });
  await renderInsights();
  for (const text of ['$25', '$80']) {
    const amount = screen.getByText(text);
    expect(amount.props.numberOfLines).toBe(1);
    expect(amount.props.maxFontSizeMultiplier).toBe(LARGE_TEXT_MAX_SCALE);
  }
});

// ABU-76: the AI card's text stops growing at the row cap, and "Worth a look" wraps inside the card.
it('caps the AI card text at the shared large-text limit and lets its heading wrap', async () => {
  setAi({ insights: AI_READY });
  await renderInsights();
  const texts = ['👀', 'Worth a look', 'You are pacing well.', 'Trim $20 from Coffee', /Re-analysing sends/, 'Ask a follow-up →'];
  for (const text of texts) {
    expect(screen.getByText(text).props.maxFontSizeMultiplier).toBe(LARGE_TEXT_MAX_SCALE);
  }
  const title = screen.getByText('Worth a look');
  expect(styleOf(title).flexShrink).toBe(1);
  expect(styleOf(sharedHost(title, screen.getByText('👀'))).flexShrink).toBe(1);
});

it('caps the first-run AI card text at the shared large-text limit', async () => {
  await renderInsights();
  for (const text of [/Get a few AI suggestions/, 'Analyse my spending', /Sends your category spend totals/]) {
    expect(screen.getByText(text).props.maxFontSizeMultiplier).toBe(LARGE_TEXT_MAX_SCALE);
  }
});

// [A1] The failed-run texts are capped too, both with and without earlier advice on screen.
it.each([
  ['a failed re-run', { summary: 'keep me', suggestions: ['a'], generated_at: 't', cycle_start: '2026-06-25', cached: false }, /Couldn’t refresh/],
  ['a failed first run', null, /Couldn’t generate insights/],
])('caps the AI card error text at the shared large-text limit after %s', async (_, insights, text) => {
  setAi({ insights, isError: true });
  await renderInsights();
  expect(screen.getByText(text).props.maxFontSizeMultiplier).toBe(LARGE_TEXT_MAX_SCALE);
});

it('renders a row per spent category with the pending portion visible', async () => {
  seedBreakdown({ spend: TWO_ROWS });
  await renderInsights();
  expect(screen.getByText('Cafes & Coffee')).toBeTruthy();
  expect(screen.getByText('Groceries')).toBeTruthy();
  expect(screen.getByText(/\$5 pending/)).toBeTruthy();
});

it('shows the Uncategorized bucket as a row', async () => {
  seedBreakdown({ spend: { coffee: posted(40), [UNCATEGORIZED_KEY]: posted(25) } });
  await renderInsights();
  expect(screen.getByText('Uncategorised')).toBeTruthy();
});

it('draws the earned-vs-spent chart when there is spend, on BOTH cycle tabs', async () => {
  seedBreakdown({ spend: TWO_ROWS, earned: 3000 });
  await renderInsights();
  expect(screen.getByTestId('insights-earned-spent')).toBeTruthy();
  // Unlike the AI coach card (current-cycle only), it stays on "Last cycle" too.
  await showLastCycle();
  expect(screen.getByTestId('insights-earned-spent')).toBeTruthy();
});

describe('the earned-vs-spent chart is never drawn over an empty/loading/error state', () => {
  it('no income and no spend → no chart', async () => {
    seedBreakdown({ earned: 0 });
    await renderInsights();
    expect(screen.queryByTestId('insights-earned-spent')).toBeNull();
  });

  it('first load → no chart, even once the income has arrived', async () => {
    // The breakdown (with earned) lands; the categories are still loading, so the spinner shows.
    seedBreakdown({ earned: 3000 });
    const held = server.hold('/categories');
    await drawInsights();
    expect(await screen.findByTestId('insights-loading')).toBeTruthy();
    await loaded([...breakdownKey, 0]);
    await refreshInAct(() => Promise.resolve());
    expect(screen.getByTestId('insights-loading')).toBeTruthy();
    expect(screen.queryByTestId('insights-earned-spent')).toBeNull();
    await refreshInAct(() => held.release());
    await settle();
    expect(await screen.findByTestId('insights-earned-spent')).toBeTruthy(); // positive control
  });

  it('an error with the income already in → no chart', async () => {
    // Categories never loaded → showError, while earned is 3000.
    seedBreakdown({ earned: 3000 });
    server.fail('/categories', 500);
    await renderInsights();
    expect(screen.getByTestId('insights-error')).toBeTruthy();
    expect(screen.queryByTestId('insights-earned-spent')).toBeNull();
  });
});

it('refreshes breakdown (query) AND AI on focus', async () => {
  await renderInsights();
  expect(refreshAiInsights).toHaveBeenCalled();
  refreshAiInsights.mockClear();
  // The first load is still fresh, and a focus refresh only re-reads stale data. Mark it stale so
  // the next focus must send a NEW breakdown read (the first-load read alone can't pass this).
  await refreshInAct(() => queryClient.invalidateQueries({ refetchType: 'none' }));
  const before = breakdownReads();

  await refreshInAct(() => fireFocus());
  await settle();

  expect(breakdownReads()).toBeGreaterThan(before);
  expect(refreshAiInsights).toHaveBeenCalled();
});

it('renders the hero total', async () => {
  seedBreakdown({ spend: TWO_ROWS }); // 25 + 80
  await renderInsights();
  // The donut centre also reads the total now, so target the hero by testID to disambiguate.
  expect(screen.getByTestId('insights-hero-total').props.children).toBe('$105');
});

// --- ABU-126: on the Duo's wide inner screen Insights fills the width in two rows of two columns ---

describe('Insights wide layout', () => {
  const hero = () => screen.getByTestId('insights-hero-total').parent!;

  // The nearest ancestor of `node` laid out as a row, inside the scroll content (null if none).
  function rowAbove(node: TestInstance) {
    for (let host = node.parent; host && host.type !== 'RCTScrollView'; host = host.parent) {
      if (styleOf(host).flexDirection === 'row') return host;
    }
    return null;
  }

  // `left` and `right` sit in the first and second columns of one row; returns that row.
  function expectColumns(left: TestInstance, right: TestInstance) {
    const row = sharedHost(left, right);
    expect(styleOf(row).flexDirection).toBe('row');
    const column = (node: TestInstance) => row.children.findIndex((child) => typeof child !== 'string' && isWithin(node, child));
    expect([column(left), column(right)]).toEqual([0, 1]);
    return row;
  }

  beforeEach(() => {
    mockWide = true;
    setAi({ insights: AI_READY });
    seedBreakdown({ spend: TWO_ROWS });
  });

  it('This cycle: full width, hero beside "Worth a look", donut and earned-vs-spent beside the category rows', async () => {
    await renderInsights();
    for (let host: TestInstance | null = hero(); host; host = host.parent) expect(styleOf(host).maxWidth).toBeUndefined();
    const top = expectColumns(hero(), screen.getByText('Worth a look'));
    const lower = expectColumns(screen.getByTestId('insights-donut'), screen.getByText('Groceries'));
    expect(lower).not.toBe(top);
    expectColumns(screen.getByTestId('insights-earned-spent'), screen.getByText('Groceries'));
    expect(styleOf(hero()).flex).toBe(1);
  });

  // [A1] The two top cards stretch to one height and start level, so nothing may sit above
  // the hero in its column: a cycle switch there makes "Worth a look" taller by the switch.
  it('This cycle: the hero and "Worth a look" are the only things in the top row', async () => {
    await renderInsights();
    const top = expectColumns(hero(), screen.getByText('Worth a look'));
    expect(isWithin(screen.getByTestId('insights-cycle-current'), top)).toBe(false);
  });

  it('Last cycle: no "Worth a look", so the hero spans the full top row', async () => {
    await renderInsights();
    await showLastCycle();
    expect(screen.queryByText('Worth a look')).toBeNull();
    expect(rowAbove(hero())).toBeNull();
  });

  it('an empty cycle shows the empty text at full width, not beside a blank column', async () => {
    seedBreakdown({});
    await renderInsights();
    expect(rowAbove(screen.getByText('No spending yet this pay cycle.'))).toBeNull();
  });

  it('at very large text the two rows still render and a spending row stacks', async () => {
    mockLarge = true;
    await renderInsights();
    expectColumns(hero(), screen.getByText('Worth a look'));
    expectColumns(screen.getByTestId('insights-donut'), screen.getByText('Groceries'));
    expectStacked(screen.getByText('Cafes & Coffee'), screen.getByText('$25'));
  });

  it('a phone keeps the one stacked column in the same order', async () => {
    mockWide = false;
    await renderInsights();
    const nodes = [
      hero(), screen.getByText('Worth a look'), screen.getByTestId('insights-donut'),
      screen.getByTestId('insights-earned-spent'), screen.getByText('Groceries'),
    ];
    expect(rowAbove(hero())).toBeNull();
    for (const node of nodes.slice(1)) expect(styleOf(sharedHost(hero(), node)).flexDirection).not.toBe('row');
    const order = screen.container.queryAll(() => true);
    const positions = nodes.map((node) => order.indexOf(node));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

// --- ABU-62: the header line, pull to refresh and the day of the pay cycle ---

describe('Insights header line, pull to refresh and day of cycle', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('shows "Updated <time>" and "day 6 of 14" on This cycle; a failed pull re-reads spending and says "Couldn\'t refresh"', async () => {
    pinToday(new Date('2026-09-18T09:40:00+10:00'));
    seedInsights(server, {
      breakdown: breakdownWire({ spend: TWO_ROWS }),
      categories: CATS,
      payCycle: { length: 14, last_pay_date: '2026-09-13', days_left: 9 },
    });
    await renderInsights();
    const header = () => within(screen.getByTestId('screen-header'));

    expect(screen.getByTestId('insights-hero-sub')).toHaveTextContent('spent across 2 categories · day 6 of 14');
    expect(header().getByTestId('insights-updated')).toHaveTextContent('Updated 9:40am');

    jest.setSystemTime(new Date('2026-09-18T10:00:00+10:00'));
    server.once('GET', '/breakdown', { status: 503 });
    const before = breakdownReads();
    await pullAndSettle();

    expect(breakdownReads()).toBeGreaterThan(before);
    await waitFor(() => expect(header().getByTestId('insights-stale')).toHaveTextContent("Couldn't refresh · showing 9:40am"));
    expect(screen.getByTestId('insights-hero-total').props.children).toBe('$105');

    await showLastCycle();
    expect(screen.getByTestId('insights-hero-sub')).not.toHaveTextContent(/day/);
  });

  it('the pay cycle fails to load → spending still shows, with no day of the cycle', async () => {
    seedBreakdown({ spend: TWO_ROWS });
    server.fail('/paycycle', 500);
    await renderInsights();
    expect(screen.getByTestId('insights-hero-total').props.children).toBe('$105');
    expect(screen.getByTestId('insights-hero-sub')).toHaveTextContent('spent across 2 categories');
    expect(screen.getByTestId('insights-hero-sub')).not.toHaveTextContent(/day/);
  });
});

// --- the hero states, pinned apart (WHIT-189): only a load/error hides the number ---

describe('hero states (no false $0)', () => {
  it('a loaded, empty breakdown (no error, not loading) shows a real $0 / 0 categories — NOT suppressed to "—"', async () => {
    await renderInsights();
    expect(screen.getByText('$0')).toBeTruthy();
    expect(screen.getByText(/across 0 categories/)).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText("Couldn't load")).toBeNull();
    expect(screen.getByText('No spending yet this pay cycle.')).toBeTruthy();
  });

  it('loading (nothing cached) → hero reads "—" / "Loading…", never $0', async () => {
    const held = server.hold('/breakdown');
    await drawInsights();
    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByText('$0')).toBeNull();

    held.release();
    expect(await screen.findByText('$0')).toBeTruthy();
  });

  it('error (nothing cached) → hero reads "—" / "Couldn\'t load", never $0', async () => {
    server.fail('/breakdown', 500);
    await renderInsights();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText("Couldn't load")).toBeTruthy();
    expect(screen.queryByText('$0')).toBeNull();
    expect(within(screen.getByTestId('insights-error')).getByText('Our server had a problem. Try again in a moment.')).toBeTruthy();
    // [A1] categories loaded but spending didn't → no "Updated <time>" over the error card
    expect(within(screen.getByTestId('screen-header')).queryByTestId('insights-updated')).toBeNull();
  });

  // [A5] breakdown is in, categories still on the way → spinner, not "$0 across 0 categories".
  it('[A5] categories held → hero reads Loading…, then the real total once they land', async () => {
    seedBreakdown({ spend: { coffee: posted(40) } });
    const held = server.hold('/categories');
    await drawInsights();
    try {
      // Only categories are outstanding: the breakdown and pay cycle have both landed.
      await waitFor(() => expect(queryClient.isFetching()).toBe(1));
      await waitFor(() => expect(server.sent('GET', '/categories')).toHaveLength(1));
      expect(queryClient.getQueryCache().findAll({ queryKey: breakdownKey })[0]?.state.status).toBe('success');
      expect(screen.getByText('Loading…')).toBeTruthy();
      expect(screen.queryByText('$0')).toBeNull();
      expect(screen.queryByTestId('insights-hero-total')).toBeNull();
    } finally {
      held.release();
    }
    expect((await screen.findByTestId('insights-hero-total')).props.children).toBe('$40');
  });

  // [A6] the error card's Retry re-reads the breakdown and the rows come back.
  it('[A6] breakdown fails once → error card → tap Retry → rows and total show', async () => {
    seedBreakdown({ spend: { coffee: posted(25) } });
    server.once('GET', '/breakdown', { status: 500 });
    await renderInsights();
    expect(screen.getByTestId('insights-error')).toBeTruthy();

    await refreshInAct(() => fireEvent.press(screen.getByTestId('insights-retry')));
    expect(await screen.findByText('Cafes & Coffee')).toBeTruthy();
    expect(screen.queryByTestId('insights-error')).toBeNull();
    expect(screen.getByTestId('insights-hero-total').props.children).toBe('$25');
  });

  it('a failed breakdown refetch over a cached row → row + total show, NO "Couldn\'t load"', async () => {
    // Cache-first (WHIT-194): showError = (isError && rows.length === 0) || categoriesError must be
    // FALSE, so the row survives. Fail-on-revert: dropping the `&& rows.length === 0` guard blanks
    // the row and shows the error here.
    seedBreakdown({ spend: { [UNCATEGORIZED_KEY]: posted(25) } });
    await renderInsights();
    expect(screen.getByText('Uncategorised')).toBeTruthy();

    server.fail('/breakdown', 500);
    await refreshInAct(() => queryClient.refetchQueries({ queryKey: breakdownKey }).catch(() => {}));
    expect(queryClient.getQueryState([...breakdownKey, 0])?.status).toBe('error'); // the refetch really failed

    expect(screen.queryByTestId('insights-error')).toBeNull();     // no error card over cached rows
    expect(screen.queryByText("Couldn't load")).toBeNull();        // hero keeps its number, not "—"
    expect(screen.getByText('Uncategorised')).toBeTruthy();        // the cached row survives
    expect(screen.getAllByText('$25').length).toBeGreaterThanOrEqual(1); // hero + row total intact
  });
});

// --- breakdown and AI are independent features on one screen ---

describe('breakdown and AI fail independently', () => {
  it('breakdown in error (rows gone, hero "—") while AI advice exists → AI card still fully renders', async () => {
    server.fail('/breakdown', 500);
    setAi({ insights: AI_READY });
    await renderInsights();
    expect(screen.getByTestId('insights-error')).toBeTruthy();
    expect(screen.getByText("Couldn't load")).toBeTruthy();
    expect(screen.getByText('You are pacing well.')).toBeTruthy();
    expect(screen.getByText('Trim $20 from Coffee')).toBeTruthy();
    expect(screen.getByLabelText('Re-analyse my spending')).toBeTruthy();
  });

  it('AI generation failed while breakdown has spend → rows + real hero total still show', async () => {
    seedBreakdown({ spend: { coffee: posted(30) } });
    setAi({ insights: null, isError: true });
    await renderInsights();
    expect(screen.getByText(/Couldn’t generate insights/)).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
    expect(screen.getByText('Cafes & Coffee')).toBeTruthy();
    // $30 appears twice (hero total + row amount); the load/error placeholder does not.
    expect(screen.getAllByText('$30').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('—')).toBeNull();
    expect(screen.queryByTestId('insights-error')).toBeNull();
  });
});

// --- AI insights (WHIT-104) — unchanged behaviour, still on the context store ---

it('tapping "Analyse my spending" calls generateAiInsights', async () => {
  await renderInsights();
  await fireEvent.press(screen.getByRole('button', { name: 'Analyse my spending' }));
  expect(generateAiInsights).toHaveBeenCalled();
});

describe('with the loan goal ready', () => {
  beforeEach(() => {
    server.seed('/loanfacts', READY_LOAN_FACTS);
    server.seed('/homeloan', { balance: 528000, as_of: null, currency: 'AUD' });
  });

  it('names home-loan figures in the note + sends a goal once the loan is ready (WHIT-134)', async () => {
    await renderInsights();
    expect(screen.getByText(/home-loan figures \(balance, rate, repayments\)/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Analyse my spending'));
    expect(generateAiInsights).toHaveBeenCalledWith(expect.objectContaining({ payoff_mode: 'ahead', mortgage_free_date: expect.any(String) }));
  });

  it('the COMPACT refresh also forwards the goal with loan figures named', async () => {
    setAi({ insights: { summary: 'ok', suggestions: ['a'], generated_at: 't', cycle_start: '2026-06-25', cached: false } });
    await renderInsights();
    expect(screen.getByText(/Re-analysing sends your category spend totals and home-loan figures/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Re-analyse my spending'));
    expect(generateAiInsights).toHaveBeenCalledWith(expect.objectContaining({ payoff_mode: 'ahead', mortgage_free_date: expect.any(String) }));
  });

  it('stays spend-only and sends no goal when the loan facts read fails', async () => {
    server.fail('/loanfacts', 500);
    await renderInsights();
    expect(screen.getByText(/Sends your category spend totals to Anthropic/)).toBeTruthy();
    expect(screen.queryByText(/home-loan figures/)).toBeNull();
    await fireEvent.press(screen.getByText('Analyse my spending'));
    expect(generateAiInsights).toHaveBeenCalledWith(null);
  });
});

it('renders the AI summary + each suggestion once generated', async () => {
  setAi({
    insights: { summary: 'You are pacing well this cycle.', suggestions: ['Trim $20 from Coffee', 'Watch Groceries'], generated_at: 't', cycle_start: '2026-06-25', cached: false },
  });
  await renderInsights();
  expect(screen.getByText('You are pacing well this cycle.')).toBeTruthy();
  expect(screen.getByText('Trim $20 from Coffee')).toBeTruthy();
  expect(screen.getByText('Watch Groceries')).toBeTruthy();
  expect(screen.getByLabelText('Re-analyse my spending')).toBeTruthy();
  expect(screen.queryByText('Analyse my spending')).toBeNull();
  expect(screen.getByText(/Re-analysing sends your category spend totals to Anthropic/)).toBeTruthy();
});

it('keeps the insight visible + swaps the refresh for a spinner while re-running', async () => {
  setAi({
    insights: { summary: 'still here', suggestions: ['a'], generated_at: 't', cycle_start: '2026-06-25', cached: false },
    isLoading: true,
  });
  await renderInsights();
  expect(screen.getByText('still here')).toBeTruthy();
  expect(screen.getByTestId('ai-refresh-busy')).toBeTruthy();
  expect(screen.queryByLabelText('Re-analyse my spending')).toBeNull();
});

it('surfaces a failed re-analyse without dropping the existing advice', async () => {
  setAi({
    insights: { summary: 'keep me', suggestions: ['a'], generated_at: 't', cycle_start: '2026-06-25', cached: false },
    isError: true,
  });
  await renderInsights();
  expect(screen.getByText('keep me')).toBeTruthy();
  expect(screen.getByText(/Couldn’t refresh/)).toBeTruthy();
  expect(screen.getByLabelText('Re-analyse my spending')).toBeTruthy();
});

it('shows a retryable error when generation failed', async () => {
  setAi({ insights: null, isError: true });
  await renderInsights();
  expect(screen.getByText(/Couldn’t generate insights/)).toBeTruthy();
  expect(screen.getByText('Try again')).toBeTruthy();
});

// --- WHIT-142: screen-reader a11y for the AI re-analyse busy/result --------------
const AI = { summary: 'ok', suggestions: ['a'], generated_at: 't', cycle_start: '2026-06-25', cached: false };

describe('AI re-analyse a11y (WHIT-142)', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('gives the re-analyse busy spinner an accessible name (labelled control is unmounted)', async () => {
    setAi({ insights: AI, isLoading: true });
    await renderInsights();
    expect(screen.getByLabelText('Re-analysing your spending')).toBeTruthy();
    expect(screen.queryByLabelText('Re-analyse my spending')).toBeNull(); // the button is gone while busy
  });

  it('announces success on the loading → done edge', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: true });
    const view = await renderInsights();
    expect(announce).not.toHaveBeenCalled(); // still analysing → nothing yet

    setAi({ insights: AI, isLoading: false, isError: false });
    await redrawInsights(view);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('Spending analysis ready.');
  });

  // WHIT-68: if the user switches to a PAST cycle mid-analysis, the coach card unmounts, so
  // the loading→done announce must NOT fire — otherwise a screen reader claims content is
  // "ready" for a card that's no longer on screen.
  it('does NOT announce when analysis finishes while viewing a past cycle (coach hidden)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: true });
    const view = await renderInsights();

    await showLastCycle(); // move to Last cycle → coach hidden
    setAi({ insights: AI, isLoading: false, isError: false });
    await redrawInsights(view);

    expect(announce).not.toHaveBeenCalled(); // withheld while the coach is off-screen
  });

  // The real regression this card guards: the announce must NOT fire except on a genuine
  // analyse/re-analyse completion — not on mount, not on a mid-load mount, not on tab focus.
  it('does NOT announce on a plain mount (never analysing)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: false });
    await renderInsights(); // useFocusEffect fires refreshAiInsights on mount — must not announce
    expect(announce).not.toHaveBeenCalled();
  });

  it('does NOT announce when it mounts already loading (no transition witnessed)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: true });
    await renderInsights();
    expect(announce).not.toHaveBeenCalled();
  });
});

// Adversarial gap tests (qa): re-arming across runs, the first-run (no-insight) completion
// path, and a stronger at-rest negative that a "fire whenever !loading" bug would fail.
describe('AI re-analyse a11y — gap tests (WHIT-142)', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  // Re-arm: two full analyse cycles must announce twice. Guards the ref reset — drop it and
  // the ref never re-arms, so the 2nd completion never announces.
  it('announces once per completion across a true→false→true→false sequence', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: true });
    const view = await renderInsights();

    setAi({ insights: AI, isLoading: false, isError: false });
    await redrawInsights(view); // 1st completion → announce #1
    expect(announce).toHaveBeenCalledTimes(1);

    setAi({ insights: AI, isLoading: true });
    await redrawInsights(view); // re-analyse starts again → no announce, re-arm
    expect(announce).toHaveBeenCalledTimes(1);

    setAi({ insights: AI, isLoading: false, isError: false });
    await redrawInsights(view); // 2nd completion → announce #2
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('Spending analysis ready.');
  });

  // First-run path, NOT gated on hasAi: a first-run generate that FAILS leaves aiInsights null
  // (hasAi stays false), so a hasAi-gated announce would wrongly stay silent. It must still
  // speak the failure. Pins both the first-run failure announce and the no-hasAi-gate contract
  // (a first-run SUCCESS can't pin it — success populates aiInsights, making hasAi true anyway).
  it('announces failure when a FIRST-RUN generate fails (aiInsights stays null → not gated on hasAi)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: null, isLoading: true });
    const view = await renderInsights();
    expect(screen.getByTestId('ai-generate-busy')).toBeTruthy(); // first-run busy element
    expect(announce).not.toHaveBeenCalled();

    setAi({ insights: null, isLoading: false, isError: true });
    await redrawInsights(view);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith("Couldn't analyse your spending. Please try again.");
  });

  // At-rest negative: announce once on a real edge, then a further at-rest re-render (e.g. a
  // focus refetch) must NOT re-announce. Guards post-completion quiescence — it catches a
  // "fire on every render while !loading" degradation (the kind that also drops dep-skipping);
  // an identical-deps re-render is otherwise skipped by React, which is itself the correct outcome.
  it('does NOT re-announce on an at-rest re-render after a completion', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    setAi({ insights: AI, isLoading: true });
    const view = await renderInsights();

    setAi({ insights: AI, isLoading: false, isError: false });
    await redrawInsights(view); // completion → announce once
    expect(announce).toHaveBeenCalledTimes(1);

    await redrawInsights(view); // same at-rest state → must stay at 1
    expect(announce).toHaveBeenCalledTimes(1);
  });
});

// WHIT-312 (qa gaps) — the earned-vs-spent chart's interaction with the screen's other states.
describe('earned-vs-spent chart — screen gaps (WHIT-312)', () => {
  // [A9] income-only cycle: the chart shows AND the "No spending yet" empty text still shows
  // (rows.length===0). Pins the CURRENT double-message behaviour so a future change to either
  // gate is a conscious decision, not a silent regression. (Flagged in the critique.)
  it('an income-only cycle shows BOTH the chart and the no-spending empty text', async () => {
    seedBreakdown({ earned: 3000 });
    await renderInsights();
    expect(screen.getByTestId('insights-earned-spent')).toBeTruthy();
    expect(screen.getByText('No spending yet this pay cycle.')).toBeTruthy();
    // Nothing spent means the whole income is surplus, so the pairing reads coherently.
    expect(screen.getByTestId('earned-vs-spent-amount').props.children).toBe('+$3,000 surplus');
  });

  // [A10] the chart's spent bar reads the SAME total as the hero — both come off categoryBreakdown,
  // so they can't diverge. 20 + 5 + 80 = 105. Guards against the chart being fed a different spend.
  it('feeds the chart the same spend total as the hero', async () => {
    seedBreakdown({ spend: TWO_ROWS, earned: 3000 });
    await renderInsights();
    expect(screen.getByTestId('insights-hero-total').props.children).toBe('$105');
    // The surplus is earned − spent = 3000 − 105: it can only read $2,895 if the chart was
    // fed the SAME $105 spend total the hero shows. A different spend would change this string.
    expect(screen.getByTestId('earned-vs-spent-amount').props.children).toBe('+$2,895 surplus');
  });

  // [A1] posted + pending both count toward earned.
  it('[A1] pending income counts: earned 1,000 posted + 500 pending vs 2,000 spend → −$500 deficit', async () => {
    seedInsights(server, {
      breakdown: { coffee: posted(2000), __earned__: { posted: 1000, pending: 500 } },
      categories: CATS,
    });
    await renderInsights();
    expect(screen.getByTestId('earned-vs-spent-amount').props.children).toBe('−$500 deficit');
  });
});

// ABU-61: on "Last cycle" the Earned vs Spent card must not still say "this cycle".
it('the earned-vs-spent message says "last cycle" after switching to Last cycle', async () => {
  seedBreakdown({ spend: TWO_ROWS, earned: 3000 });
  await renderInsights();
  expect(screen.getByTestId('earned-vs-spent-message').props.children).toContain('this cycle');
  await showLastCycle();
  const message = screen.getByTestId('earned-vs-spent-message').props.children;
  expect(message).toContain('last cycle');
  expect(message).not.toContain('this cycle');
});

// Car with two subs, used by the refund-line and remainder suites below.
const CAR_CATS = [
  { id: 'car', name: 'Car', icon: 'car', bucket: 'Living', parent: null },
  { id: 'petrol', name: 'Petrol', icon: 'car', bucket: 'Living', parent: 'car' },
  { id: 'tolls', name: 'Tolls', icon: 'car', bucket: 'Living', parent: 'car' },
];

// petrol 60, tolls net -30 (floored to 0), car node netted to 30 + a tolls refund line.
function seedCarRefund() {
  seedBreakdown({
    spend: { petrol: posted(60), tolls: posted(0) },
    rollup: { nodes: { car: posted(30) }, refunds: { car: [{ id: 'tolls', amount: -30 }] } },
  }, CAR_CATS);
}

describe('Insights refund line (WHIT-349)', () => {
  beforeEach(seedCarRefund);

  it('shows the netted parent, then a tappable refund line when expanded', async () => {
    await renderInsights();
    // The Car parent renders (its netted $30 total is locked in the logic test).
    expect(screen.getByText('Car')).toBeTruthy();
    // Collapsed: the refund line isn't shown yet.
    expect(screen.queryByText(/refund/)).toBeNull();

    // Expand Car -> the refund line appears, reconciling petrol 60 - 30 = 30.
    await fireEvent.press(screen.getByText('Car'));
    expect(screen.getByText('Petrol')).toBeTruthy();
    expect(screen.getByText('Tolls')).toBeTruthy();
    expect(screen.getByText(/refund/)).toBeTruthy();

    // A tap on the refund line drills into the refunded sub's transactions.
    await fireEvent.press(screen.getByText('Tolls'));
    expect(routerSpies.push).toHaveBeenCalledWith(expect.stringContaining('/category/tolls'));
  });
});

// ABU-61: a parent row's open/close arrow is drawn from the GLYPH set, never the grey "?" that
// Icon falls back to for a name it doesn't know.
describe('Insights parent row arrow', () => {
  beforeEach(seedCarRefund);

  const parentRow = () => screen.getByRole('button', { name: /Car/ });
  const drawn = (inner: string) => `<svg viewBox="0 0 24 24">${inner.replace(/currentColor/g, C.textDim)}</svg>`;

  it('shows the right arrow when closed and the down arrow when open, never "?"', async () => {
    await renderInsights();
    let xmls = xmlsIn(parentRow());
    expect(xmls).toContain(drawn(GLYPH.chevron));
    expect(xmls).not.toContain(drawn(ICON.q));

    await fireEvent.press(screen.getByText('Car'));
    xmls = xmlsIn(parentRow());
    expect(xmls).toContain(drawn(GLYPH.chevronDown));
    expect(xmls).not.toContain(drawn(ICON.q));
  });

  // [A3] ABU-63: the shared row header's right block is a column, so the arrow needs its own row
  // to sit beside the amount rather than above it.
  it('puts the arrow beside the amount, not above it', async () => {
    await renderInsights();
    const arrow = parentRow().queryAll((n) => n.props.xml === drawn(GLYPH.chevron))[0];
    const amount = within(parentRow()).getByText('$30');
    expect(styleOf(sharedHost(arrow, amount)).flexDirection).toBe('row');
  });
});

describe('Insights refund line gaps (WHIT-349)', () => {
  beforeEach(seedCarRefund);

  it('the hero shows the NETTED parent total (30), never the floored-leaf sum (60)', async () => {
    await renderInsights();
    // The hero total reads the netted cycle spend: car node 30, NOT petrol's floored 60.
    expect(screen.getByTestId('insights-hero-total').props.children).toBe('$30');
  });
});

describe('Insights remainder/Other plug (WHIT-357/375)', () => {
  // petrol 100, tolls net -30 (floored to 0 -> refund line), car node 130. The visible children sum to
  // 100 + (-30) = 70, under-summing the node (130) -> WHIT-357 plugs a +60 "Other" line under car.
  // $60 appears nowhere else on screen (100 / 130 / 30 are the other amounts), so it uniquely marks the plug.
  beforeEach(() => {
    seedBreakdown({
      spend: { petrol: posted(100), tolls: posted(0) },
      rollup: { nodes: { car: posted(130) }, refunds: { car: [{ id: 'tolls', amount: -30 }] } },
    }, CAR_CATS);
  });

  // Climb to the enclosing row card (styles.row is the only node with borderRadius 20).
  function rowCard(node: TestInstance): TestInstance {
    let n: TestInstance | null = node;
    while (n) {
      if (styleOf(n).borderRadius === 20) return n;
      n = n.parent;
    }
    throw new Error('no enclosing row card');
  }
  // A category-bar track (styles.track: height 8) — present on a real spend row, absent on a plug/refund.
  const tracksIn = (card: TestInstance) => card.queryAll((n) => styleOf(n).height === 8);

  it('hides the "Other" plug until the parent is expanded, then shows it un-barred and un-tappable', async () => {
    await renderInsights();
    // Collapsed: the plug is not shown.
    expect(screen.queryByText('Pending/refund adjustment')).toBeNull();

    // Expand Car -> children + the refund line + the adjustment plug appear.
    await fireEvent.press(screen.getByText('Car'));
    expect(screen.getByText('Petrol')).toBeTruthy();
    const other = screen.getByText('Pending/refund adjustment');
    expect(other).toBeTruthy();

    const card = rowCard(other);
    // NO bar/track under the plug row — while a real spend row does have one, so the lookup finds tracks.
    expect(tracksIn(card)).toHaveLength(0);
    expect(tracksIn(rowCard(screen.getByText('Petrol')))).not.toHaveLength(0);
    // NOT tappable — no button in the row, and pressing it drills nowhere.
    expect(within(card).queryByRole('button')).toBeNull();
    await fireEvent.press(other);
    expect(routerSpies.push).not.toHaveBeenCalled();
  });

  // WHIT-375 — [A1] gap symmetric to the breakdown refund test. insightsRemainderLine only locked
  // the refund COLOUR (green) + tappability, never that its AMOUNT is UNSIGNED. The refund's spent is
  // -30; the shared breakdownLineStyle must drop the sign so the line reads "$30", never "-$30" (the
  // historical drift the card guards). Fail-on-revert: sign the helper's amount and this flips to "-$30".
  it('renders the refund line amount UNSIGNED ("$30", never "-$30")', async () => {
    await renderInsights();
    await fireEvent.press(screen.getByText('Car'));

    const refundCard = rowCard(screen.getByText('Tolls'));
    expect(within(refundCard).getByText('$30')).toBeTruthy();   // unsigned credit
    expect(within(refundCard).queryByText('-$30')).toBeNull();  // never the signed drift
  });

  it('a NEGATIVE "Other" plug renders its minus sign (WHIT-357 R1) so the rows visibly still add up', async () => {
    // Trigger-2 shape: car own spend 100, but its node is 60 (a dropped net-negative sub ate 40).
    // The plug is -40. `fmt` strips the sign, so without the R1 fix this renders "$40" and the rows
    // read as 100 + 40 = 140 under a $60 parent. Assert the minus is shown.
    seedBreakdown({
      spend: {
        car: posted(100),      // car's OWN directly-tagged spend -> "Directly in Car" 100
        petrol: posted(0),     // a sub that floored away (keeps car a parent)
      },
      rollup: { nodes: { car: posted(60) } },   // node 60 < own 100 -> -40 plug
    }, CAR_CATS);
    await renderInsights();
    await fireEvent.press(screen.getByText('Car'));

    const other = screen.getByText('Pending/refund adjustment');
    const card = rowCard(other);
    // The amount shows the sign: "-$40", not a bare "$40".
    expect(within(card).getByText('-$40')).toBeTruthy();
    expect(within(card).queryByText('$40')).toBeNull();   // no unsigned amount that would mislead
  });
});

// Spending + income categories for the toggle and share-bar suites below.
const SIDE_CATS = [
  ...CATS,
  { id: 'salary', name: 'Salary', icon: 'briefcase', bucket: 'Income' },
  { id: 'dividends', name: 'Dividends', icon: 'trend', bucket: 'Income' },
];

function seedSides(wire: { spend?: Spend; earned?: number; income?: Spend }) {
  seedBreakdown(wire, SIDE_CATS);
}

describe('Insights spending/earning toggle (WHIT-373)', () => {
  // Spend + income both present, so the toggle has content on both sides.
  const BOTH = {
    spend: { coffee: posted(20), groceries: posted(80) },
    earned: 3500,
    income: { salary: posted(3000), dividends: posted(500) },
  };

  describe('Spending / Earning toggle (WHIT-373)', () => {
    it('defaults to Spending in a neutral tint: category rows show, income does not', async () => {
      seedSides(BOTH);
      await renderInsights();
      // ABU-63: rose means "over budget", so the active Spending switch is neutral, like the cycle switch.
      expect(styleOf(screen.getByTestId('insights-side-spending')).backgroundColor).toBe(tint(C.accentAlt, 0.16));
      // ABU-63: each row now says its share of spend, so the bar caption is gone.
      expect(screen.queryByTestId('insights-bars-caption')).toBeNull();
      expect(screen.getByText('Cafes & Coffee')).toBeTruthy();
      expect(screen.getByText('80% of spend')).toBeTruthy();
      expect(screen.queryByText('Salary')).toBeNull();                            // income hidden
      expect(screen.queryByTestId('insights-income-caption')).toBeNull();
    });

    it('switching to Earning shows income sources and hides the category rows', async () => {
      seedSides(BOTH);
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('Salary')).toBeTruthy();
      expect(screen.getByText('$3,000')).toBeTruthy();
      expect(screen.getByText('Dividends')).toBeTruthy();
      expect(screen.getByTestId('insights-income-caption')).toBeTruthy();         // income caption
      expect(screen.queryByText('Cafes & Coffee')).toBeNull();                    // spending hidden
      expect(screen.queryByTestId('insights-bars-caption')).toBeNull();
    });

    it('taps an income source into its transactions for the selected cycle', async () => {
      seedSides(BOTH);
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      await fireEvent.press(screen.getByText('Salary'));
      expect(routerSpies.push).toHaveBeenCalledWith('/category/salary?cycle=0');
    });

    it('Earning with spend but no income sources shows the empty message, not a category row', async () => {
      // Old server (or all sources net ~$0): earned lifted but no per-source map. The toggle still
      // shows because spend is present; the Earning side is an honest empty, not a dead end.
      seedSides({ spend: { coffee: posted(40) }, earned: 3000 });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('No income yet this pay cycle.')).toBeTruthy();
      expect(screen.queryByText('Cafes & Coffee')).toBeNull();
    });

    it('shows a pending sub-line and a reversed (clawed-back) source correctly', async () => {
      seedSides({
        spend: { coffee: posted(40) },
        earned: 3150,
        income: { salary: { posted: 3000, pending: 250 }, dividends: posted(-100) },
      });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('$250 pending')).toBeTruthy();      // positive pending sub-line
      expect(screen.getByText('-$100')).toBeTruthy();             // clawback renders signed
    });

    it('income-only cycle: toggle shows; default Spending reads empty; Earning lists the income', async () => {
      seedSides({ earned: 3000, income: { salary: posted(3000) } });
      await renderInsights();
      expect(screen.getByTestId('insights-side-earning')).toBeTruthy();           // toggle shows (income present)
      expect(screen.getByText('No spending yet this pay cycle.')).toBeTruthy();    // default Spending is honest-empty
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('Salary')).toBeTruthy();
    });

    it('no toggle when the cycle is fully empty', async () => {
      seedSides({ earned: 0 });
      await renderInsights();
      expect(screen.queryByTestId('insights-side-spending')).toBeNull();          // nothing to switch to
      expect(screen.queryByTestId('insights-side-earning')).toBeNull();
      expect(screen.getByText('No spending yet this pay cycle.')).toBeTruthy();
    });
  });
});

describe('Insights earning share bars (WHIT-373)', () => {
  // The income share bars are inline Views filled with the SOURCE's chart-palette colour (WHIT chart
  // palette — each source its own colour, matching the pie, not a flat green). They're the only nodes
  // whose raw backgroundColor is a CATEGORY_COLORS hex: chips are rgba(tint) and the EarnedVsSpent card
  // bars are C.good/C.bad (not in the ramp), so neither matches. Collect each matching fill's width.
  const RAMP = new Set<string>(CATEGORY_COLORS);
  function incomeBarWidths(node: unknown, acc: string[] = []): string[] {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) { node.forEach((n) => incomeBarWidths(n, acc)); return acc; }
    const n = node as { props: { style?: unknown; testID?: string }; children?: unknown[] };
    const flat = styleOf(n);
    if (RAMP.has(flat.backgroundColor)) {
      acc.push(String(flat.width));
    }
    if (Array.isArray(n.children)) n.children.forEach((c) => incomeBarWidths(c, acc));
    return acc;
  }

  describe('Insights "Earning" share bars (WHIT-373)', () => {
    // [B1] Two positive sources → two green bars sized by share of shown income (3000 vs 500 of 3500).
    // The bigger source's bar must be wider. FAIL-ON-REVERT: if barPct divided by `earned` (or dropped
    // the incomeShareTotal denominator) the widths change; if the guard let the plug/reversed rows bar,
    // the count changes.
    it('[B1] draws a proportional green bar per positive source, biggest widest', async () => {
      seedSides({ spend: { coffee: posted(20) }, earned: 3500, income: { salary: posted(3000), dividends: posted(500) } });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      const widths = incomeBarWidths(screen.toJSON());
      expect(widths).toHaveLength(2);
      // salary 3000/3500 ≈ 85.7% ; dividends 500/3500 ≈ 14.3%
      expect(parseFloat(widths[0])).toBeCloseTo((3000 / 3500) * 100, 5);
      expect(parseFloat(widths[1])).toBeCloseTo((500 / 3500) * 100, 5);
      expect(parseFloat(widths[0])).toBeGreaterThan(parseFloat(widths[1]));
    });

    // [B2] The muted reconcile plug is not a real source: it must render its label, get NO green bar,
    // and NOT be tappable. earned 3120 vs one 3000 source ⇒ a 120 plug. FAIL-ON-REVERT: wrapping the
    // muted row in a Pressable (drill) makes the press fire routerSpies.push; letting the plug bar makes the
    // width count 2.
    it('[B2] the muted reconcile plug gets no bar and does not drill', async () => {
      seedSides({ spend: { coffee: posted(40) }, earned: 3120, income: { salary: posted(3000) } });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('Pending/refund adjustment')).toBeTruthy();
      // only the real source (salary) gets a green bar — the plug does not
      expect(incomeBarWidths(screen.toJSON())).toHaveLength(1);
      // tapping the plug row navigates nowhere (it has no Pressable wrapper)
      await fireEvent.press(screen.getByText('Pending/refund adjustment'));
      expect(routerSpies.push).not.toHaveBeenCalled();
      // the real source still drills
      await fireEvent.press(screen.getByText('Salary'));
      expect(routerSpies.push).toHaveBeenCalledWith('/category/salary?cycle=0');
    });

    // [B3] Every source clawed back this cycle → the positive denominator is 0. Rows still render (as
    // −$X), but NO bar may be drawn — no div-by-zero, no NaN width. earned = shownAmount so no plug.
    // NOTE: double-guarded (the `incomeShareTotal > 0` denominator AND the per-row `r.amount > 0` gate),
    // so no single revert reddens this — it's a defensive regression guard, not a fail-on-revert test.
    it('[B3] an all-reversed cycle renders rows but zero bars (denominator 0 is safe)', async () => {
      seedSides({ earned: -300, income: { salary: posted(-200), dividends: posted(-100) } });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('-$200')).toBeTruthy();
      expect(screen.getByText('-$100')).toBeTruthy();
      expect(incomeBarWidths(screen.toJSON())).toHaveLength(0); // no green bars at all
    });

    // [B4] Stale-side carry: a user on Earning who moves to a spend-only cycle keeps the toggle (spend
    // has content) and lands on an honest "No income" empty — never a blank, never a category row on
    // the Earning side. Documents the clamp's real behaviour (side = sideChoice while the toggle shows).
    it('[B4] Earning choice carried into a later spend-only cycle shows the income empty, toggle intact', async () => {
      seedSides({ spend: { coffee: posted(20) }, earned: 3500, income: { salary: posted(3000) } });
      await renderInsights();
      await fireEvent.press(screen.getByTestId('insights-side-earning'));
      expect(screen.getByText('Salary')).toBeTruthy();
      // the other cycle's data arrives: spend only, no income sources
      server.once('GET', '/breakdown', { body: breakdownWire({ spend: { coffee: posted(20) }, earned: 0 }) });
      await showLastCycle();
      expect(screen.getByTestId('insights-side-earning')).toBeTruthy();        // toggle stays (spend present)
      expect(screen.getByText('No income in that pay cycle.')).toBeTruthy();    // honest (past-cycle) empty, not a spend row
      expect(screen.queryByText('Cafes & Coffee')).toBeNull();                 // still on Earning, spend hidden
      expect(incomeBarWidths(screen.toJSON())).toHaveLength(0);
    });
  });
});
