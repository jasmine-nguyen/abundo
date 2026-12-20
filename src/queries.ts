import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useQuery, useInfiniteQuery, useQueryClient, replaceEqualDeep } from '@tanstack/react-query';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { fetchBudgets, fetchBudgetTransactions, fetchBreakdown, fetchCategories, fetchCategoryTransactions, fetchPayCycle, fetchTransactions, fetchAccountFeed, fetchTransactionsFeed, fetchTransactionsSearch, fetchUncategorizedFeed, fetchUncategorizedCount, fetchUncategorizedMerchants, fetchFilingSuggestions, fetchLoanFacts, fetchHomeLoan, fetchRepayment, fetchAccountBalances, refreshAccountBalances, fetchGoals, fetchMilestones, fetchAiInsights, listRules } from './api';
import type { AccountBalance, BudgetRollup, CategorySpend, DateRange, RuleRecord, GoalRecord, HomeLoan, LoanFacts, MilestoneRecord, PayCycle, Repayment, TransactionFeedPage, TransactionSearchResult, TransactionFilters, UncategorizedMerchants, FilingSuggestions } from './api';
import { cycleClockView, nextPayday, cycleName } from './payCycle';
import { loanFactsReady, toBudget, toCategory, toRule, readIncomeSources, EARNED_KEY, EMPTY_LOAN_FACTS } from './model';
import { readTransactionCopies } from './transactionCache';
import { RECONCILE_EPSILON } from './theme';
import type { Budget, HomeLoanState, Rule } from './model';
import type { Category, Transaction } from './types';
import { categoriesKey, payCycleKey, budgetsKey, budgetTransactionsKey, categoryTransactionsKey, breakdownKey, transactionsKey, uncategorizedFeedKey, accountFeedKey, transactionsRecentKey, transactionsSearchKey, uncategorizedCountKey, uncategorizedMerchantsKey, filingSuggestionsKey, loanFactsKey, homeLoanKey, repaymentKey, accountBalancesKey, rulesKey, goalsKey, milestonesKey, aiInsightsKey } from './queryKeys';
import { getStatus, subscribe } from './auth';
import { accountSummaries, hasTransactionFilters, NO_TRANSACTION_FILTERS } from './context';
import { homeLoanProgressLine } from './homeLoanAccount';

// --- auth gating -------------------------------------------------------------
// Queries must NOT fire before login (the reads throw "Not signed in") and MUST fire
// the moment auth flips to 'authed' (a login, or a Face-ID unlock). Subscribe to the
// same auth-status store the gate uses: when status changes, `enabled` flips and the
// query runs. Gate on the exact
// 'authed' string (not merely "not anon"), so a 'locked' session — whose token read
// returns undefined — doesn't fire a doomed request.
const isAuthedSnapshot = (): boolean => getStatus() === 'authed';

export function useIsAuthed(): boolean {
  return useSyncExternalStore(subscribe, isAuthedSnapshot, isAuthedSnapshot);
}

// --- pure selectors over the raw API payloads (unit-tested in the logic project) ---
// Fail LOUDLY on a malformed list payload (a wrapped or changed shape): the query rejects → the
// screen shows its error card instead of a cryptic "raw.map is not a function" later.
// Array.isArray also rejects null/undefined. A genuinely empty list is `[]`, which passes.
function expectArray<T>(raw: unknown, path: string): T[] {
  if (!Array.isArray(raw)) throw new Error(`expected an array from ${path}, got ${typeof raw}`);
  return raw as T[];
}

// On a first load a malformed /categories also surfaces WHIT-194's categoriesError.
export function selectCategories(raw: unknown[]): Category[] {
  return expectArray(raw, '/categories').map(toCategory);
}
// WHIT-195: map the server rules into the client Rule shape (value→pattern,
// isNew:false for loaded rules). Reuses the same toRule the store uses, so the cache and
// the store's optimistic double-write agree field-for-field.
// A malformed /rules rejects rather than silently rendering "0 rules" over data the user has.
export function selectRules(raw: RuleRecord[]): Rule[] {
  return expectArray<RuleRecord>(raw, '/rules').map(toRule);
}
export function selectBudgets(rollups: Record<string, BudgetRollup>): Budget[] {
  return Object.entries(rollups)
    .filter(([, rollup]) => rollup.target > 0) // skip target<=0 so budget math never divides by 0
    .map(([id, rollup]) => toBudget(id, rollup));
}
// WHIT-233: the /goals payload is already the client GoalRecord shape (the server owns no
// mapping), so this is a passthrough that only fails loudly on a malformed shape.
export function selectGoals(raw: unknown): GoalRecord[] {
  return expectArray(raw, '/goals');
}
// WHIT-367: the /milestones payload is already the client MilestoneRecord shape (a passthrough).
// A malformed one rejects the query → the screen keeps its built-in default plan.
export function selectMilestones(raw: unknown): MilestoneRecord[] {
  return expectArray(raw, '/milestones');
}

// Server default — used for the
// cycle clock before the payCycle query resolves so the hero shows a sensible "days
// left" rather than NaN on the very first paint.
export const DEFAULT_PAY_CYCLE: PayCycle = { length: 14, last_pay_date: '2024-01-03' };

// A query that ERRORED with nothing cached — a FIRST-LOAD failure, not a background-refetch
// failure over good data (TanStack v5 retains `.data` on the latter). Composites use this to
// force their error card ONLY when there's no last-good value to fall back on, so a failed
// background refetch keeps the cached rows (cache-first). Powers payCycleError (WHIT-72),
// categoriesError (WHIT-194), and — since WHIT-121 — homeLoanError + repaymentError; a bare
// `.isError` in any of them would wrongly surface an error over a cached last-good value.
function firstLoadError(q: { isError: boolean; data: unknown }): boolean {
  return q.isError && q.data === undefined;
}

// --- the individual queries (each auth-gated) --------------------------------
export function useCategoriesQuery(enabled: boolean) {
  return useQuery({ queryKey: categoriesKey, queryFn: fetchCategories, enabled, select: selectCategories });
}

// The full-history uncategorized count. Longer staleTime than the default (it's a whole-history
// server walk): it stays cached between focuses and is invalidated after any categorise / delete,
// so it's refreshed exactly when it can actually change, not on every redraw.
export function useUncategorizedCountQuery(enabled: boolean) {
  return useQuery({ queryKey: uncategorizedCountKey, queryFn: fetchUncategorizedCount, enabled, staleTime: 5 * 60_000 });
}

// Returns `number | undefined` — undefined while loading / errored / pre-auth, so each consumer
// falls back to the LOCAL loaded-page count (never to 0) and only trusts a RESOLVED value.
export function useUncategorizedCount(): number | undefined {
  return useUncategorizedCountQuery(useIsAuthed()).data;
}

export function usePayCycleQuery(enabled: boolean) {
  return useQuery({ queryKey: payCycleKey, queryFn: fetchPayCycle, enabled });
}

// The server derives the window from the stored pay cycle, so the KEY is flat and budgets
// fetches in parallel with the pay cycle (WHIT-72).
export function useBudgetsQuery(enabled: boolean) {
  return useQuery({
    queryKey: budgetsKey,
    queryFn: () => fetchBudgets(),
    enabled,
    select: selectBudgets,
  });
}

// The transactions behind one budget's total — the current cycle's whole subtree,
// server-filtered to the contributing rows and newest-first, so the budget-detail list
// sums to the header (the old 7-day feed under-counted a longer cycle). Per-id key.
export function useBudgetTransactionsQuery(categoryId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...budgetTransactionsKey, categoryId],
    queryFn: () => fetchBudgetTransactions(categoryId),
    enabled: enabled && !!categoryId,
  });
}

// The transactions behind one /breakdown row, for the category drill-in — the whole
// selected cycle, server-scoped to one category (or the uncategorized bucket), so the
// list reconciles with the Insights card (the old 7-day feed under-counted / went empty
// for last cycle). Keyed per category AND cycle, like useBreakdownQuery. A date range (the
// Ask Abundo deep link, card 609) replaces the cycle; its key stays under the same prefix, so the
// categorise writes' prefix invalidation still refreshes it.
export function useCategoryCycleTransactionsQuery(categoryId: string, cycle: number, enabled: boolean, range?: DateRange) {
  return useQuery({
    queryKey: range
      ? [...categoryTransactionsKey, categoryId, 'range', range.from, range.to]
      : [...categoryTransactionsKey, categoryId, cycle],
    queryFn: () => fetchCategoryTransactions(categoryId, cycle, range),
    enabled: enabled && !!categoryId,
  });
}

// Breakdown is already the Record<category id, {posted, pending}> the selector wants,
// so no `select`. WHIT-189. Flat key + parallel fetch like budgets (WHIT-72). WHIT-68:
// the key is suffixed with `cycle` so each pay cycle's breakdown caches independently;
// `breakdownKey` stays the flat prefix, so `['breakdown']` invalidations
// still prefix-match and refresh every cached cycle.
export function useBreakdownQuery(cycle: number, enabled: boolean) {
  return useQuery({
    queryKey: [...breakdownKey, cycle],
    queryFn: () => fetchBreakdown(cycle),
    enabled,
  });
}

// A cursor-paged feed as an infinite query (shared by the two transaction feeds below).
function useCursorFeed<P extends { nextCursor?: string | null }>(
  queryKey: readonly unknown[],
  fetchPage: (cursor?: string) => Promise<P>,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
}

// The Transactions tab's all-accounts feed as an infinite query: the first page is the
// newest batch (no cursor), each "Load More" fetches the next (older) page via the prior
// page's nextCursor, and hasNextPage goes false when the server returns nextCursor === null.
export function useTransactionsFeedQuery(enabled: boolean) {
  return useCursorFeed(transactionsKey, fetchTransactionsFeed, enabled);
}

// One account's own history as an infinite query (ABU-67), behind the account page's Load More.
export function useAccountFeedQuery(accountId: string, enabled: boolean) {
  return useCursorFeed(
    [...accountFeedKey, accountId],
    (cursor) => fetchAccountFeed(accountId, cursor),
    enabled && !!accountId,
  );
}

// The bounded "recent" list (server rolling window) behind the dot and the goal-edit picker —
// its OWN key, so the feed's Load More can't grow or disturb it.
export function useRecentTransactionsQuery(enabled: boolean) {
  return useQuery({ queryKey: transactionsRecentKey, queryFn: fetchTransactions, enabled });
}

// The Picker/Confirm sheets resolve the tapped transaction from the FEED cache. The tab-bar dot
// moved to the bounded recent query, so nothing else keeps the feed warm app-wide; the
// always-mounted tab bar mounts the feed's first page here (as it used to for the badge), so a
// sheet opened before the Transactions tab is ever visited still resolves the newest rows.
export function useKeepTransactionsFeedWarm(): void {
  useTransactionsFeedQuery(useIsAuthed());
}

// The Transactions-tab search over ALL history (WHIT-576). While a new query loads, the previous
// result stays as a placeholder — but only from the SAME tab, so the Uncategorized tab's matches
// never flash on the All tab (or the reverse).
export function useTransactionsSearchQuery(tab: 'all' | 'uncategorized', query: string, enabled: boolean, filters: TransactionFilters = NO_TRANSACTION_FILTERS) {
  return useQuery({
    queryKey: [...transactionsSearchKey, tab, query, filters.account, filters.from, filters.to],
    queryFn: () => fetchTransactionsSearch(tab, query, filters),
    enabled,
    placeholderData: (previous: TransactionSearchResult | undefined, previousQuery) =>
      previousQuery?.queryKey[1] === tab ? previous : undefined,
  });
}

// The Uncategorized tab's own feed as an infinite query: same shape and cursor semantics as the
// all-accounts feed, but each page is server-filtered to uncategorized charges. hasNextPage stays
// true while nextCursor is non-null — a page can come back sparse (or empty) with more history
// behind it, so "Load More" keeps working until the server exhausts history.
export function useUncategorizedFeedQuery(enabled: boolean) {
  return useCursorFeed(uncategorizedFeedKey, fetchUncategorizedFeed, enabled);
}

/** Resolve a tapped transaction by id across every list cache it might live in — the
 *  all-accounts feed, the uncategorized feed (a deep-history unfiled row shown on the
 *  Uncategorized tab lives ONLY here), the bounded recent window, each account page's own
 *  history (ABU-67: an older row loaded there lives ONLY there), and the search results (WHIT-576: a deep-history match lives only
 *  there). One place, so the picker, confirm sheet, and detail screen can't drift on
 *  which caches they search. Only LOADED pages are in cache, but only loaded rows are ever
 *  visible/tappable, so that is exactly the set the user can act on. */
export interface TransactionResolver {
  findTx: (id: string) => Transaction | undefined;
  transactions: Transaction[]; // the de-duped union, for "has anything loaded yet" checks
}
// A version counter that ticks ONLY when a ['budgetTransactions', *],
// ['categoryTransactions', *], ['transactionsSearch', *] or ['accountFeed', *] cache's DATA changes ('updated' /
// 'removed'). It's the reactive trigger for the resolver's
// point-in-time getQueriesData reads below: those caches aren't observed by a useQuery here,
// so without this a note/tag edit that patches them wouldn't re-run the merge. Observer events
// ('observerAdded', 'observerOptionsUpdated', …) are skipped (WHIT-614): a screen that mounts one
// of these queries re-applies its options on every redraw, so counting them bumps the version →
// redraw → options re-applied → bump, an endless loop. The key-prefix
// filter is deliberate — useTransactionResolver is also used by the root-mounted picker/confirm
// sheets, so an unfiltered subscription would recompute on every unrelated cache event (the
// balance poller, feed refetches). getVersion returns the ref's integer, referentially stable
// between unrelated renders, so useSyncExternalStore never loops.
function useScopedTransactionCachesVersion(queryClient: QueryClient): number {
  const versionRef = useRef(0);
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' && event.type !== 'removed') return;
        const key = event.query.queryKey[0];
        if (key === budgetTransactionsKey[0] || key === categoryTransactionsKey[0] || key === transactionsSearchKey[0] || key === accountFeedKey[0]) {
          versionRef.current += 1;
          onStoreChange();
        }
      }),
    [queryClient],
  );
  const getVersion = () => versionRef.current;
  return useSyncExternalStore(subscribe, getVersion, getVersion);
}

export function useTransactionResolver(): TransactionResolver {
  const authed = useIsAuthed();
  const queryClient = useQueryClient();
  const feedQuery = useTransactionsFeedQuery(authed);
  // Read the uncategorized feed PASSIVELY (enabled: false) — it reads the cache the Uncategorized
  // tab warms, but never fires its own whole-history scan. Deep-history unfiled rows are only
  // visible/tappable on that tab (which keeps this cache warm), so the resolver never needs to
  // fetch: an always-enabled query here would run the fill-loop-to-cap on every picker/detail open
  // from any screen, only to return a page that (being page 1) can't even contain a deep row.
  const uncategorizedFeedQuery = useUncategorizedFeedQuery(false);
  const recentQuery = useRecentTransactionsQuery(authed);
  // Also span the budget-detail and Insights category-drill caches, so a charge tapped from
  // those lists resolves too. They live in their own per-category (and per-cycle) caches the
  // feed/recent queries never touch; an older one-off (scrolled out of the recent window) that
  // lives ONLY there used to resolve to nothing and show a false "not found". scopedVersion
  // re-runs the merge when one of those caches changes (getQueriesData is a point-in-time read).
  const scopedVersion = useScopedTransactionCachesVersion(queryClient);
  // Feed / uncategorized / recent / search FIRST, so their fresher (optimistically-patched) copy
  // wins the de-dup over a stale budget/category copy of the same charge. A deep-history search
  // match (WHIT-576) lives only in the search cache.
  // The feed/uncategorized/recent data and scopedVersion aren't read in the body: they are the
  // reactivity triggers that re-run this point-in-time read when a copy changes.
  const transactions = useMemo(
    () => readTransactionCopies(queryClient, { includeScopedLists: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the triggers above are the deps
    [feedQuery.data, uncategorizedFeedQuery.data, recentQuery.data, scopedVersion, queryClient],
  );
  const findTx = useCallback(
    (id: string) => transactions.find((transaction) => transaction.transaction_id === id),
    [transactions],
  );
  return { findTx, transactions };
}

// WHIT-191a: the user's home-loan facts (un-windowed).
export function useLoanFactsQuery(enabled: boolean) {
  return useQuery({ queryKey: loanFactsKey, queryFn: fetchLoanFacts, enabled });
}

// WHIT-833: this cycle's saved AI insights (a free read). Single-shot like the old store read: a
// failed refresh just keeps the summary already shown.
export function useAiInsightsQuery(enabled: boolean) {
  return useQuery({ queryKey: aiInsightsKey, queryFn: fetchAiInsights, enabled, retry: false });
}

// WHIT-197: the live home-loan balance. The API's `as_of` (snake) maps to the store's
// `asOf` so the Goal/milestone selectors read the same HomeLoanState shape as before.
// A null balance is a normal success (the poller hasn't run yet) — not an error — so
// the screens keep their "—"/"Fetching…" placeholder rather than an error state.
export function selectHomeLoan(raw: HomeLoan): HomeLoanState {
  return { balance: raw.balance, asOf: raw.as_of };
}
// WHIT-204: keep-last-good for the live balance. The poller can return a NULL balance
// (its row not yet written) AFTER a real one has loaded; without this, selectHomeLoan would
// map that null straight through and drop the Goal/milestone hero back to its "—"/"Fetching…"
// placeholder. As `structuralSharing`, this runs on every fetch — on BOTH the raw `HomeLoan`
// and the selected `HomeLoanState`, which each carry `.balance`: if the incoming balance is
// null but the previous value had a non-null one, keep the previous (same reference → the
// observer memoises `select`, so the loaded HomeLoanState survives). A first-ever null
// (oldData undefined) still yields null — a genuine "not polled yet" success, not a drop.
// Otherwise defer to replaceEqualDeep (TanStack's own default) so a deeply-equal refetch
// preserves referential identity and doesn't churn a re-render.
function keepLastGoodBalance<T>(oldData: T | undefined, newData: T): T {
  const prev = oldData as { balance: number | null } | undefined;
  const next = newData as { balance: number | null } | undefined;
  if (next?.balance == null && prev != null && prev.balance != null) return oldData as T;
  return replaceEqualDeep(oldData, newData);
}
export function useHomeLoanQuery(enabled: boolean) {
  return useQuery({ queryKey: homeLoanKey, queryFn: fetchHomeLoan, enabled, select: selectHomeLoan, structuralSharing: keepLastGoodBalance });
}

// WHIT-197: the most recent home-loan repayment (server-derived). Null-filled when
// none is on record — a graceful empty state, not an error.
export function useRepaymentQuery(enabled: boolean) {
  return useQuery({ queryKey: repaymentKey, queryFn: fetchRepayment, enabled });
}

// WHIT-212: live balance per account. Poller-fed (no write path invalidates it); an empty
// [] before the first poll is a normal success, not an error — the app shows a "—"
// placeholder per card. Kept SECONDARY to the transaction list: it is deliberately NOT
// folded into the Transactions composite's loading/error status, so a balances hiccup can
// never blank the transaction list or the account cards (which derive from transactions).
export function useAccountBalancesQuery(enabled: boolean) {
  return useQuery({ queryKey: accountBalancesKey, queryFn: fetchAccountBalances, enabled });
}

// WHIT-233: the user's savings/debt goals. Empty [] before the first goal is created — a
// normal success, not an error (the hub shows its "no goals yet" state). selectGoals guards
// the shape so a malformed payload rejects the query rather than crashing a downstream .map.
export function useGoalsQuery(enabled: boolean) {
  return useQuery({ queryKey: goalsKey, queryFn: fetchGoals, enabled, select: selectGoals });
}

// WHIT-367: the user's saved milestone plan. Empty [] until they save one — a normal success,
// not an error (the screen falls back to the built-in default plan). selectMilestones guards the
// shape so a malformed payload rejects the query rather than crashing a downstream .map.
export function useMilestonesQuery(enabled: boolean) {
  return useQuery({ queryKey: milestonesKey, queryFn: fetchMilestones, enabled, select: selectMilestones });
}

// WHIT-195: the categorisation rules. Mapped in the queryFn (not `select`) so the cache
// holds Rule[] — the same shape the store's optimistic double-write mirrors, which lets a
// freshly-created rule carry its client-only isNew "NEW" badge through the coexistence
// window (a raw-RuleRecord cache couldn't).
export function useRulesQuery(enabled: boolean) {
  return useQuery({ queryKey: rulesKey, queryFn: async () => selectRules(await listRules()), enabled });
}

// WHIT-517: the "file by shop" payload. Fail loudly on a malformed shape (missing / non-array
// `groups`) so the screen shows its error card + Retry rather than crashing a downstream .map or
// silently rendering an empty list over real data. Array.isArray also rejects null/undefined.
export function selectUncategorizedMerchants(raw: UncategorizedMerchants): UncategorizedMerchants {
  if (!raw || !Array.isArray(raw.groups)) {
    throw new Error(
      `selectUncategorizedMerchants: expected a groups array from /uncategorized/merchants, got ${typeof (raw as { groups?: unknown } | null)?.groups}`);
  }
  return raw;
}

// The unfiled charges grouped by shop for the "File by shop" screen (WHIT-517). Longer staleTime
// (a whole-history server walk, like the count at useUncategorizedCountQuery) so it stays cached
// during a filing session; refreshAfterApplyRules invalidates it after a sweep so a filed shop
// leaves the list. selectUncategorizedMerchants guards the shape.
export function useUncategorizedMerchantsQuery(enabled: boolean) {
  return useQuery({ queryKey: uncategorizedMerchantsKey, queryFn: fetchUncategorizedMerchants, enabled, select: selectUncategorizedMerchants, staleTime: 5 * 60_000 });
}

// The grouped shops for the current user — `merchants` is undefined while loading / errored /
// pre-auth (each consumer treats undefined as "not loaded yet", never as "no shops").
// `enabled` (WHIT-552) lets the caller also gate on having a backlog, so a caught-up user skips
// the whole-history walk; it defaults to on so the "File by shop" sheet — only reachable once the
// button has shown (count > 0) — keeps its auth-only behaviour.
export function useUncategorizedMerchants(enabled: boolean = true) {
  const q = useUncategorizedMerchantsQuery(useIsAuthed() && enabled);
  return { merchants: q.data, isLoading: q.isLoading, isError: q.isError };
}

// WHIT-542: rules suggested from the user's hand-filing habits. Fail loudly on a malformed shape
// (missing / non-array `suggestions`) so a downstream .map can't crash and a broken payload can't
// silently render as "no suggestions" over real data.
export function selectFilingSuggestions(raw: FilingSuggestions): FilingSuggestions {
  if (!raw || !Array.isArray(raw.suggestions)) {
    throw new Error(
      `selectFilingSuggestions: expected a suggestions array from /filing-suggestions, got ${typeof (raw as { suggestions?: unknown } | null)?.suggestions}`);
  }
  return raw;
}

// The suggested rules for the "File by shop" screen (WHIT-542). Longer staleTime (a whole-history
// server walk, like useUncategorizedMerchantsQuery) so it stays cached during a filing session;
// refreshAfterApplyRules invalidates it after a sweep so an accepted suggestion leaves the list.
export function useFilingSuggestionsQuery(enabled: boolean) {
  return useQuery({ queryKey: filingSuggestionsKey, queryFn: fetchFilingSuggestions, enabled, select: selectFilingSuggestions, staleTime: 5 * 60_000 });
}

// The suggested rules for the current user — `suggestions` is undefined while loading / errored /
// pre-auth (a suggestion is a nudge, never load-bearing, so a consumer just shows nothing then).
// `enabled` defaults on, gated on auth, so it rides the File-by-shop sheet's own visibility.
export function useFilingSuggestions(enabled: boolean = true) {
  const q = useFilingSuggestionsQuery(useIsAuthed() && enabled);
  return { suggestions: q.data?.suggestions, isLoading: q.isLoading, isError: q.isError };
}

// WHIT-203: the shared category-taxonomy hook. Every screen/overlay that only needs to
// LABEL something by category (the rules list, transaction rows, the pickers, the tab
// badge, the category screens) reads it from here — the single auth-gated ['categories']
// query — instead of the old store's `s.categories`/`s.category`. Surfaces both the array
// (callers that filter/sort the pickable list) and the null-tolerant `category(id)` lookup.
export interface CategoriesData {
  categories: Category[];
  category: (id: string | null) => Category | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  refetchStale: () => void;
}
// A single frozen empty array for the not-yet-loaded case, so `categories` keeps a STABLE
// identity across renders while the query is cold. A fresh `?? []` each render would make
// every consumer's `[categories]`-keyed memo/effect re-fire on every redraw — and in
// category/edit that turned an effect into an infinite re-render loop (WHIT-244).
const EMPTY_CATEGORIES: Category[] = [];
// The taxonomy plus its null-tolerant lookup, shared by every composite that labels rows.
// Takes the already-computed `authed` flag so the composite gates its queries once.
function useCategoryLookup(authed: boolean) {
  const categoriesQuery = useCategoriesQuery(authed);
  const categories = categoriesQuery.data ?? EMPTY_CATEGORIES;
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const category = useCallback((id: string | null) => (id == null ? undefined : byId.get(id)), [byId]);
  return { categoriesQuery, categories, category };
}
export function useCategories(): CategoriesData {
  const { categoriesQuery, categories, category } = useCategoryLookup(useIsAuthed());
  const { isLoading, isError, refetch, refetchStale } = useCombineScreenQueries([categoriesQuery]);
  return { categories, category, isLoading, isError, refetch, refetchStale };
}

// WHIT-203: the shared pay-cycle hook — for the readers that need the cycle name / window
// but not the whole Budgets composite (the Settings "Pay cycle" row, the pay-cycle sheet).
// Falls back to the server default so cycleName/window are sensible before the read lands.
export interface PayCycleData {
  payCycle: PayCycle;
  cycleLen: number;
  daysLeft: number;
  cycleName: string;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  payCycleReady: boolean; // the pay cycle has loaded (or is cached), so days left is real, not the default
}
// The pay cycle every reader shows: the default until the real one loads (payCycleReady says which).
function readPayCycle(data: PayCycle | undefined) {
  const payCycle = data ?? DEFAULT_PAY_CYCLE;
  return { payCycle, ...cycleClockView(payCycle), payCycleReady: data !== undefined };
}
export function usePayCycle(): PayCycleData {
  const authed = useIsAuthed();
  const payCycleQuery = usePayCycleQuery(authed);
  const view = readPayCycle(payCycleQuery.data);
  return { ...view, cycleName: cycleName(view.payCycle.length), isLoading: payCycleQuery.isLoading, isError: payCycleQuery.isError, refetch: () => payCycleQuery.refetch() };
}

// --- shared screen-composite status plumbing (WHIT-204) ----------------------
// Every screen composite below repeats the SAME four status fields over its underlying
// queries. Hoisted here so the subtle semantics live in one place:
//   - isLoading = OR of the queries' `.isLoading`. Load-bearing: v5 `.isLoading` is
//     `isPending && isFetching`, NOT `isPending` — a DISABLED (auth-gated, or dependency-
//     errored) query reports isPending:true but isLoading:false, so ORing isLoading never
//     strands a spinner over an errored dependency (the way ORing isPending would). This is
//     the WHIT-188 code-critic/qa #1 fix, now enforced in ONE place.
//   - isError  = OR of the queries' `.isError`.
//   - refetch  = fire every query (the inline Retry / pull-to-refresh).
//   - refetchStale = fire only the queries whose data has gone stale (focus refresh with no
//     request storm), gated on each query result's built-in `.isStale`.
// It's a hook (calls useCallback), hence the `use` prefix. refetch/refetchStale keep a
// stable identity across renders (see useLatestRef), so a consumer's useFocusEffect fires
// only on real focus — never on every redraw (WHIT-668).
interface CombinedQueryStatus {
  isLoading: boolean;
  isError: boolean;
  error: unknown; // the first failed query's error (an error card's reason line)
  refreshError: unknown; // WHIT-713: see refreshStatus
  updatedAt: number;
  refetch: () => Promise<unknown>;
  refetchStale: () => void;
}
// The minimal slice of a query result the plumbing reads — every UseQueryResult satisfies it
// structurally, so composites pass their query objects straight in without a cast.
interface ScreenQuery {
  isLoading: boolean;
  isError: boolean;
  isStale: boolean;
  isRefetchError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  refetch: () => Promise<unknown>;
}
// WHIT-713: a refresh that failed over data already showing. TanStack keeps `data` on a failed
// refetch, so the screen still shows the old numbers; `refreshError` lets it say so quietly.
// `updatedAt` is the OLDEST load time among the queries, so the "showing <time>" line never
// overstates how fresh the screen is. 0 when nothing has loaded.
function refreshStatus(queries: ScreenQuery[]): { refreshError: unknown; updatedAt: number } {
  const failed = queries.find((q) => q.isRefetchError);
  const loadTimes = queries.map((q) => q.dataUpdatedAt).filter((time) => time > 0);
  const updatedAt = loadTimes.length > 0 ? Math.min(...loadTimes) : 0;
  return { refreshError: failed ? failed.error : null, updatedAt };
}
// TanStack results are new objects every render, so focus callbacks read them through a ref
// to keep a stable identity — otherwise each redraw reruns the focus refetch (WHIT-668).
function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
function useCombineScreenQueries(queries: ScreenQuery[]): CombinedQueryStatus {
  const isLoading = queries.some((q) => q.isLoading);
  const isError = queries.some((q) => q.isError);
  const error = queries.find((q) => q.isError)?.error ?? null;
  const latest = useLatestRef(queries);
  const refetch = useCallback(() => Promise.all(latest.current.map((q) => q.refetch())), [latest]);
  const refetchStale = useCallback(() => { latest.current.forEach((q) => { if (q.isStale) q.refetch(); }); }, [latest]);
  return { isLoading, isError, error, ...refreshStatus(queries), refetch, refetchStale };
}

// --- the Budgets screen's composite view -------------------------------------
export interface BudgetsScreenData {
  budgets: Budget[];
  budgetsLoaded: boolean; // budgets have loaded at least once (else every category looks unbudgeted)
  category: (id: string) => Category | undefined;
  categories: Category[];
  breakdown: Record<string, CategorySpend> | undefined; // undefined until loaded, so no false $0 sub-rows
  cycleLen: number;
  cycleName: string;
  daysLeft: number;
  nextPayday: string; // ISO "YYYY-MM-DD" of the payday that ends the current cycle, for the hero and the income rows' "next pay ~Fri" ('' if unknown)
  isLoading: boolean; // actively loading with nothing cached yet → show a spinner
  isError: boolean; // a read failed after its retries → show the inline retry
  // WHIT-72: the pay-cycle read failed with NO cached cycle. Budgets now fetch in parallel
  // (not gated on the pay cycle), so a first-load pay-cycle failure would otherwise render
  // budget rows against the DEFAULT cycle — a wrong "days left" + pace. Force the error card
  // instead. Guarded on data===undefined so a background refetch over a cached cycle keeps
  // the rows (cache-first), mirroring WHIT-194's categoriesError.
  payCycleError: boolean;
  payCycleReady: boolean; // the pay cycle has loaded (or is cached), so days left is real, not the default
  error: unknown; // the failed read's error → the error card's offline-vs-server reason (WHIT-713)
  refreshError: unknown; // a refresh failed over budgets already showing → the quiet stale line
  updatedAt: number; // when the showing data loaded (oldest of the reads), 0 if never
  refetch: () => Promise<unknown>; // force a refresh (the inline Retry button, and the pull)
  refetchStale: () => void; // focus refresh — only refetches queries that have gone stale
}

/**
 * Everything the Budgets screen (and its budget math) needs, assembled from the
 * auth-gated queries. Budgets, pay cycle, and categories all fetch in PARALLEL on auth
 * (WHIT-72): the budgets key is flat and the server derives its own window, so budgets no
 * longer waits for the pay cycle — killing the cold-open waterfall. cycleLen/daysLeft for
 * the hero still come from the pay-cycle query below, not the budgets payload.
 */
export function useBudgetsScreenData(): BudgetsScreenData {
  const authed = useIsAuthed();
  const payCycleQuery = usePayCycleQuery(authed);
  const { payCycle, cycleLen, daysLeft, payCycleReady } = readPayCycle(payCycleQuery.data);
  const nextPaydayDate = nextPayday(payCycle);

  const budgetsQuery = useBudgetsQuery(authed);
  const { categoriesQuery, categories, category } = useCategoryLookup(authed);
  // ABU-122: this cycle's per-category spend for the untargeted sub-rows. It refreshes with the
  // screen but never shows the error card or spinner: a failure just hides those rows.
  const breakdownQuery = useBreakdownQuery(0, authed);

  const status = useCombineScreenQueries([payCycleQuery, budgetsQuery, categoriesQuery, breakdownQuery]);
  const { isLoading, isError, error } = useCombineScreenQueries([payCycleQuery, budgetsQuery, categoriesQuery]);
  // WHIT-72: a first-load pay-cycle failure (no cached cycle) → force the error card, else
  // budgets would render against the DEFAULT cycle (wrong days-left/pace).
  const payCycleError = firstLoadError(payCycleQuery);

  return {
    budgets: budgetsQuery.data ?? [],
    budgetsLoaded: budgetsQuery.data !== undefined,
    category,
    cycleLen,
    cycleName: cycleName(payCycle.length),
    daysLeft,
    nextPayday: nextPaydayDate,
    payCycleError,
    payCycleReady,
    categories,
    breakdown: breakdownQuery.data,
    ...status,
    isLoading,
    isError,
    error,
  };
}

// --- the budget-detail screen's composite view (WHIT-203) --------------------
// app/budget/[id].tsx feeds budgetDetail(s, id), which reads the taxonomy + budgets +
// the category's transactions + the cycle window. Same shape as the Budgets composite
// plus the transaction list.
export interface BudgetDetailScreenData {
  category: (id: string | null) => Category | undefined;
  budgets: Budget[];
  transactions: Transaction[];
  cycleLen: number;
  daysLeft: number;
  isLoading: boolean;
  isError: boolean;
  payCycleError: boolean; // WHIT-72: first-load pay-cycle failure → the pace/projection can't be trusted
  refetch: () => Promise<unknown>; // force a refresh (the inline Retry button, and the pull)
  refetchStale: () => void;
}
export function useBudgetDetailScreenData(categoryId: string): BudgetDetailScreenData {
  const authed = useIsAuthed();
  const payCycleQuery = usePayCycleQuery(authed);
  const { cycleLen, daysLeft } = readPayCycle(payCycleQuery.data);

  const budgetsQuery = useBudgetsQuery(authed); // parallel fetch, flat key (WHIT-72)
  // The list is the whole cycle's subtree, computed server-side from the SAME window as
  // the header total, so the rows sum to the number — not the old rolling 7-day feed.
  const budgetTransactionsQuery = useBudgetTransactionsQuery(categoryId, authed);
  const { categoriesQuery, category } = useCategoryLookup(authed);

  const status = useCombineScreenQueries([payCycleQuery, budgetsQuery, budgetTransactionsQuery, categoriesQuery]);
  const payCycleError = firstLoadError(payCycleQuery); // WHIT-72

  return {
    category,
    budgets: budgetsQuery.data ?? [],
    transactions: budgetTransactionsQuery.data ?? [],
    cycleLen,
    daysLeft,
    payCycleError,
    ...status,
  };
}

// --- the Insights screen's composite view (WHIT-189) -------------------------
export interface InsightsScreenData {
  breakdown: Record<string, CategorySpend>;
  // Total earned this cycle (all Income-bucket categories), server-computed over the
  // same window as spend, for the Earned-vs-Spent chart (WHIT-312). 0 when the response
  // carries no __earned__ bucket (no income, or an older server).
  earned: number;
  // The __earned__ total broken out PER SOURCE (WHIT-366/376): each Income-bucket category that
  // earned this cycle, biggest-first. `amount` (posted + pending) can be NEGATIVE for a source
  // clawed back this cycle — the drill screen renders it as a "−$X" reversal row (a net-negative
  // source sorts last). Only an exact-$0-net source is dropped. Empty when there's no income (or
  // an older server with no __income__ key).
  incomeSources: { id: string; posted: number; pending: number; amount: number }[];
  category: (id: string) => Category | undefined;
  isLoading: boolean; // actively loading with nothing cached yet → show a spinner
  isError: boolean; // a read failed after its retries → show the inline retry
  // WHIT-194: categories failed with NO cached taxonomy — real-category breakdown rows
  // can't be labelled, so the breakdown total is untrustworthy and the screen must show
  // the error (not a partial hero built from just the taxonomy-free Uncategorized bucket).
  // Guarded on data===undefined so it fires ONLY on a never-succeeded (first-load) read;
  // a background-refetch failure over good cached taxonomy retains `data` (TanStack v5),
  // keeps this false, and the cached rows keep rendering (cache-first preserved) — the same
  // firstLoadError data-guard the goal reads use, so a cached last-good value always wins.
  categoriesError: boolean;
  error: unknown; // the failed read's error → the error card's offline-vs-server reason (WHIT-713)
  refreshError: unknown; // a refresh failed over spending already showing → the quiet stale line
  updatedAt: number; // when the showing data loaded (oldest of the reads), 0 if never
  refetch: () => Promise<unknown>; // force a refresh (the inline Retry button, and the pull)
  refetchStale: () => void; // focus refresh — only refetches queries that have gone stale
}

/**
 * The Insights tab's spend-by-category data, assembled from the auth-gated queries.
 * Breakdown and categories fetch in PARALLEL on auth (WHIT-72). The server derives the
 * breakdown window from the stored pay cycle, so Insights never reads the pay cycle and a
 * pay-cycle failure doesn't blank it. The AI-insights feature on that screen stays on the
 * old context store — it is NOT here.
 */
export function useInsightsScreenData(cycle = 0): InsightsScreenData {
  const authed = useIsAuthed();
  // WHIT-68: `cycle` (0 = current, n = nth prior) selects the historical breakdown window.
  const breakdownQuery = useBreakdownQuery(cycle, authed); // parallel fetch, cycle-keyed
  const { categoriesQuery, category } = useCategoryLookup(authed);

  const status = useCombineScreenQueries([breakdownQuery, categoriesQuery]);
  // WHIT-194: see InsightsScreenData.categoriesError. firstLoadError ⇒ the categories read has
  // never succeeded, so there's no taxonomy to label real-category rows (cache-first preserved).
  const categoriesError = firstLoadError(categoriesQuery);

  // Earned rides in the breakdown response's __earned__ bucket (server-computed over the
  // same window as spend). posted + pending, matching how the spend total combines both.
  // Absent (no income, or an older server) ⇒ 0, so the chart falls back gracefully.
  const earnedEntry = breakdownQuery.data?.[EARNED_KEY];
  const earned = earnedEntry ? earnedEntry.posted + earnedEntry.pending : 0;

  // Per-source income for the drill-into-Earned screen (WHIT-366/376). A source clawed back this
  // cycle rides the __income__ map as a NEGATIVE net (server sends the signed per-source value) —
  // keep it so the screen can show it as a "−$X" reversal and the rows reconcile to `earned`. Drop
  // only an exact-$0-net source (no phantom $0 row); RECONCILE_EPSILON is the shared float-dust
  // tolerance. Sort biggest-first, so a negative source sorts last. The screen joins each id to the taxonomy.
  const incomeSources = useMemo(() => {
    const sources = readIncomeSources(breakdownQuery.data ?? {}) ?? {};
    return Object.entries(sources)
      .map(([id, s]) => ({ id, posted: s.posted, pending: s.pending, amount: s.posted + s.pending }))
      .filter((s) => Math.abs(s.amount) >= RECONCILE_EPSILON)
      .sort((a, b) => b.amount - a.amount);
  }, [breakdownQuery.data]);

  return { breakdown: breakdownQuery.data ?? {}, earned, incomeSources, category, categoriesError, ...status };
}

// Pull-to-refresh (Accounts, Transactions, account page): fetch FRESH balances live from the bank
// (throttled server-side), then seed the cache so the cards update. Throws on failure so the screen
// owns the toast and TanStack keeps the last-good balances (never blanks the cards). cancelQueries
// first: an in-flight stored GET (the mount fetch, or a reconnect revalidate) can otherwise resolve
// AFTER the seed and clobber the fresh value back to the once-a-day number (a timing-dependent race).
export function useRefreshLiveBalances(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    const fresh = await refreshAccountBalances();
    await queryClient.cancelQueries({ queryKey: accountBalancesKey });
    queryClient.setQueryData(accountBalancesKey, fresh);
  }, [queryClient]);
}

// --- the Transactions screen's composite view (WHIT-190a) --------------------
// The bounded "recent" shape (tab-bar dot, goal-edit picker). No Load More.
export interface RecentTransactionsScreenData {
  transactions: Transaction[];
  category: (id: string | null) => Category | undefined;
  balances: Map<string, AccountBalance>; // account_id → live balance (WHIT-212); empty until polled
  isLoading: boolean; // first load, nothing cached yet → spinner
  isError: boolean; // a read failed after retries → inline retry
  isFetching: boolean; // any first-page/list fetch in flight (incl. a background refetch) — a background-activity flag on the shared shape. NOT the pull spinner (WHIT-363 — the screen owns that via a local `pulling` flag).
  refetch: () => Promise<unknown>; // force refresh (inline Retry / pull)
  refetchStale: () => void; // focus refresh — only refetches stale queries
}
// WHIT-576: the tab's search over ALL history. `results` holds the server's matches for the
// current query — or, while it loads, the previous same-tab query's (a placeholder).
export interface TransactionsSearchState {
  active: boolean; // a server search query is set
  results: Transaction[];
  answered: boolean; // the server has answered the CURRENT query (not a placeholder)
  truncated: boolean; // the server's result cap cut off older matches
  matchCount: number; // every match, cut-off ones included (0 until answered)
  matchTotal: number; // signed dollar total of every match (0 until answered)
  isError: boolean;
  retry: () => void;
}
// The Transactions TAB adds cursor pagination ("Load More") on top of the recent shape.
export interface TransactionsScreenData extends RecentTransactionsScreenData {
  search: TransactionsSearchState;
  hasMore: boolean; // more (older) history to page in → show the Load More control
  loadMore: () => void; // fetch the next (older) page
  isLoadingMore: boolean; // the next page is in flight → Load More spinner (NOT the pull spinner)
  loadMoreFailed: boolean; // the last next-page load failed, so loading on scroll waits for a tap (ABU-139)
  refetchList: () => Promise<unknown>; // pull: refresh the list (feed + categories), NOT balances
  refreshLiveBalances: () => Promise<void>; // pull: fetch fresh balances live from the bank
  error: unknown; // the failed list read's error (the error card's reason line)
  refreshError: unknown; // WHIT-713: a list refresh failed over rows already showing (see refreshStatus)
  updatedAt: number; // when the showing list last loaded; 0 when nothing has
  bankSynced: BankSyncedAccount[]; // WHIT-858: each account's latest bank delivery, by name; [] before a load
}

// One account's latest bank delivery (WHIT-858): `id` is the account id, `at` epoch ms.
export interface BankSyncedAccount { id: string; name: string; at: number }
const EMPTY_BANK_SYNCED: BankSyncedAccount[] = [];

// A single frozen empty list for the cold case, so `transactions` keeps a STABLE identity
// across renders while a query is cold — otherwise every [transactions]-keyed memo/effect on
// the tab, dot, and sheets re-fires on each redraw (the WHIT-244 trap).
const EMPTY_TX: Transaction[] = [];

// The live per-account balances map the transaction composites share. Takes the
// already-computed `authed` flag so the composite gates its queries once.
function useBalancesMap(authed: boolean) {
  const balancesQuery = useAccountBalancesQuery(authed);
  // Secondary data: a balances failure/empty just means the cards show "Updating…", so it is NOT
  // combined into isLoading/isError (it must not blank the list).
  const balances = useMemo(
    () => new Map((balancesQuery.data ?? []).map((b) => [b.account_id, b])),
    [balancesQuery.data],
  );
  return { balances, balancesLoaded: balancesQuery.isSuccess };
}

// Load More over a paged feed: whether older pages remain, a guarded "fetch the next page" (no
// double fetch while one is in flight), and whether one is loading now.
function useFeedPaging(feedQuery: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; fetchNextPage: () => unknown }) {
  const loadMore = useCallback(() => {
    if (feedQuery.hasNextPage && !feedQuery.isFetchingNextPage) feedQuery.fetchNextPage();
  }, [feedQuery]);
  return { hasMore: feedQuery.hasNextPage, loadMore, isLoadingMore: feedQuery.isFetchingNextPage, loadMoreFailed: feedQuery.isFetchNextPageError };
}

// A pull SNAPS a paged feed back to its newest page: trim to the first page, so the refetch that
// follows is one round trip. Keeps the list's original load time: setQueryData stamps "now"
// otherwise, and a failed refetch would then claim the trimmed list is fresh (WHIT-713).
function trimFeedToFirstPage(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  feedQuery: { data?: InfiniteData<TransactionFeedPage>; dataUpdatedAt: number },
): void {
  if (!feedQuery.data || feedQuery.data.pages.length <= 1) return;
  queryClient.setQueryData<InfiniteData<TransactionFeedPage>>(
    queryKey,
    { pages: feedQuery.data.pages.slice(0, 1), pageParams: feedQuery.data.pageParams.slice(0, 1) },
    { updatedAt: feedQuery.dataUpdatedAt },
  );
}

/** The Transactions TAB: the list feed (with Load More), the category taxonomy for the row
 *  selectors, and the live per-account balances (WHIT-212). No pay-cycle window.
 *
 *  `tab` selects the list source: 'all' is the all-accounts feed; 'uncategorized' is the
 *  server-filtered uncategorized feed, so the tab lists real unfiled charges from full history
 *  (matching the badge) rather than client-filtering the general feed's loaded pages. Every
 *  derived field — transactions, isLoading/isError/isFetching, hasMore/loadMore, and the
 *  refetch paths — swaps to the active feed with the tab, so the spinner/error/empty/Load-More
 *  states stay coherent. Defaults to 'all', so the other caller (Accounts) is
 *  unaffected and never mount the uncategorized query. */
export function useTransactionsScreenData(tab: 'all' | 'uncategorized' = 'all', searchQuery = '', filters: TransactionFilters = NO_TRANSACTION_FILTERS): TransactionsScreenData {
  const authed = useIsAuthed();
  const searchActive = searchQuery !== '' || hasTransactionFilters(filters);
  const searchQueryResult = useTransactionsSearchQuery(tab, searchQuery, authed && searchActive, filters);
  const onUncategorized = tab === 'uncategorized';
  // Both hooks are always called (rules of hooks); the uncategorized one only FETCHES on its tab.
  const allFeedQuery = useTransactionsFeedQuery(authed);
  const uncategorizedFeedQuery = useUncategorizedFeedQuery(authed && onUncategorized);
  const feedQuery = onUncategorized ? uncategorizedFeedQuery : allFeedQuery;
  const activeFeedKey = onUncategorized ? uncategorizedFeedKey : transactionsKey;
  const { categoriesQuery, category } = useCategoryLookup(authed);
  const { balances } = useBalancesMap(authed);
  const queryClient = useQueryClient();

  // Flatten the active feed's loaded pages into one newest-first list, with a stable identity
  // while cold.
  const transactions = useMemo(
    () => (feedQuery.data ? feedQuery.data.pages.flatMap((p) => p.transactions) : EMPTY_TX),
    [feedQuery.data],
  );

  // Read from the all-accounts feed on both tabs (it's always loaded), named like the Accounts tab
  // from its loaded rows, and sorted by name so Load More or a new delivery never reorders them.
  const bankSynced = useMemo(() => {
    const pages = allFeedQuery.data?.pages ?? [];
    const syncedAt = pages[0]?.bankSyncedAt;
    if (!syncedAt) return EMPTY_BANK_SYNCED;
    const allFeedTransactions = pages.flatMap((p) => p.transactions);
    return accountSummaries({ transactions: allFeedTransactions }, Object.keys(syncedAt))
      .filter((account) => account.id in syncedAt)
      .map((account) => ({ id: account.id, name: account.name, at: syncedAt[account.id] }));
  }, [allFeedQuery.data]);

  const isLoading = feedQuery.isLoading || categoriesQuery.isLoading;
  const isError = feedQuery.isError || categoriesQuery.isError;
  // A background-fetch flag on the shared composite shape (WHIT-190a): first-page/list activity,
  // excluding a Load More (isFetchingNextPage). The pull spinner is NOT driven off this (WHIT-363) —
  // the screen owns it via a local `pulling` flag cleared in .finally(); no consumer reads this today.
  const isFetching = (feedQuery.isFetching && !feedQuery.isFetchingNextPage) || categoriesQuery.isFetching;

  const { hasMore, loadMore, isLoadingMore, loadMoreFailed } = useFeedPaging(feedQuery);

  // Refresh — the approved "keep your place, re-check on return" behaviour:
  //  • focus (refetchStale): re-check the loaded pages IN PLACE — refetch each by its own stable
  //    cursor, so the newest batch refreshes and the user keeps their scroll position. staleTime
  //    (45s) gates it, so rapid tab-switching doesn't refetch.
  //  • manual pull / inline Retry: SNAP to newest — trim to the first page, then refetch it fresh
  //    (+ the taxonomy). One round-trip, and it re-pages history cleanly from the top.
  const refetchList = useCallback(() => {
    // Under a search, refresh the search instead of the feed — unless the feed failed with nothing
    // loaded: its full-screen error then hides the search too, so Retry must recover the feed.
    const feedErrorHidesSearch = feedQuery.isError && transactions.length === 0;
    if (searchActive && !feedErrorHidesSearch) {
      return Promise.all([
        searchQueryResult.refetch(),
        categoriesQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: uncategorizedCountKey }),
      ]);
    }
    trimFeedToFirstPage(queryClient, activeFeedKey, feedQuery);
    // WHIT-501: a pull is the user's explicit "get me the latest", so refresh the whole-history
    // uncategorized tally alongside the list. Without this the badge/dot keep a fresh-cached number
    // (5min staleTime) while the pull loads brand-new unfiled rows into the list — badge says 3, list
    // shows 5. invalidate → the always-mounted count query refetches; awaited so the pull spinner
    // stays up until the number the feature exists to make accurate has actually refreshed.
    return Promise.all([
      feedQuery.refetch(),
      categoriesQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: uncategorizedCountKey }),
    ]);
  }, [feedQuery, categoriesQuery, queryClient, activeFeedKey, searchActive, searchQueryResult, transactions]);
  // Inline Retry (list-load error) refreshes the list AND re-reads the STORED balances — cheap,
  // no live bank call. The live call is pull-only (refreshLiveBalances). Balances stay out of
  // isFetching/isError so a balances hiccup can't blank or stick-spin the list (WHIT-212/363).
  const refetch = useCallback(() => Promise.all([
    refetchList(),
    queryClient.refetchQueries({ queryKey: accountBalancesKey }),
  ]), [refetchList, queryClient]);
  const refreshLiveBalances = useRefreshLiveBalances();
  const latest = useLatestRef({ categoriesQuery, feedQuery, searchActive, searchQueryResult });
  const refetchStale = useCallback(() => {
    const { categoriesQuery, feedQuery, searchActive, searchQueryResult } = latest.current;
    if (categoriesQuery.isStale) categoriesQuery.refetch();
    if (searchActive) {
      if (searchQueryResult.isStale) searchQueryResult.refetch();
      return;
    }
    if (feedQuery.isStale) feedQuery.refetch(); // refetches every loaded page in place (keeps place)
  }, [latest]);

  const { data: searchData, isPlaceholderData: searchIsPlaceholder, isError: searchIsError, isFetching: searchIsFetching, refetch: refetchSearch } = searchQueryResult;
  const searchAnswered = searchActive && !!searchData && !searchIsPlaceholder;
  const search = useMemo<TransactionsSearchState>(() => ({
    active: searchActive,
    results: (searchActive && searchData?.transactions) || EMPTY_TX,
    answered: searchAnswered,
    truncated: searchAnswered && !!searchData?.truncated,
    // 0 while re-asking, so a re-file or delete never shows the old figures.
    matchCount: (searchAnswered && !searchIsFetching && searchData?.matchCount) || 0,
    matchTotal: (searchAnswered && !searchIsFetching && searchData?.matchTotal) || 0,
    // A manual Retry keeps the error flag set while it runs; report it as searching again instead.
    isError: searchActive && searchIsError && !searchIsFetching,
    retry: () => { refetchSearch(); },
  }), [searchActive, searchAnswered, searchData, searchIsError, searchIsFetching, refetchSearch]);

  // Balances stay out, as with isError: a balances hiccup isn't a list refresh failure.
  const { refreshError, updatedAt } = refreshStatus([feedQuery, categoriesQuery]);
  const error = feedQuery.error ?? categoriesQuery.error;

  return { search, transactions, category, balances, isLoading, isError, error, refreshError, updatedAt, bankSynced, isFetching, refetch, refetchStale, refetchList, refreshLiveBalances, hasMore, loadMore, isLoadingMore, loadMoreFailed };
}

/** The bounded "recent" reads (tab-bar dot, goal-edit picker): a fixed
 *  server-window list on its OWN key, so it can't grow or drift as the tab's feed pages back
 *  through history. Same composite shape the tab had before it moved to the feed. */
export function useRecentTransactionsScreenData(): RecentTransactionsScreenData {
  const authed = useIsAuthed();
  const recentQuery = useRecentTransactionsQuery(authed);
  const { categoriesQuery, category } = useCategoryLookup(authed);
  const { balances } = useBalancesMap(authed);

  const status = useCombineScreenQueries([recentQuery, categoriesQuery]);
  const isFetching = recentQuery.isFetching || categoriesQuery.isFetching;
  return {
    transactions: recentQuery.data ?? EMPTY_TX,
    category,
    balances,
    isFetching,
    ...status,
  };
}

export type AccountTransactionsScreenData = Omit<RecentTransactionsScreenData, 'isFetching' | 'refetchStale'>
  & Pick<TransactionsScreenData, 'hasMore' | 'loadMore' | 'isLoadingMore'>
  & { balancesLoaded: boolean };

/** The account page (ABU-67): this account's own paged history (newest page first, Load More for
 *  older), the category lookup and the live balances. A pull snaps back to the newest page. */
export function useAccountTransactionsScreenData(accountId: string): AccountTransactionsScreenData {
  const authed = useIsAuthed();
  const feedQuery = useAccountFeedQuery(accountId, authed);
  const { categoriesQuery, category } = useCategoryLookup(authed);
  // ABU-140: "account not found" needs a settled balances read — a balance-only account (the
  // home loan) is unknown until then.
  const { balances, balancesLoaded } = useBalancesMap(authed);
  const queryClient = useQueryClient();

  const transactions = useMemo(
    () => (feedQuery.data ? feedQuery.data.pages.flatMap((p) => p.transactions) : EMPTY_TX),
    [feedQuery.data],
  );
  const { isLoading, isError } = useCombineScreenQueries([feedQuery, categoriesQuery]);

  const paging = useFeedPaging(feedQuery);
  const refetch = useCallback(() => {
    trimFeedToFirstPage(queryClient, [...accountFeedKey, accountId], feedQuery);
    return Promise.all([
      feedQuery.refetch(),
      categoriesQuery.refetch(),
      queryClient.refetchQueries({ queryKey: accountBalancesKey }),
    ]);
  }, [queryClient, accountId, feedQuery, categoriesQuery]);

  return { transactions, category, balances, balancesLoaded, isLoading, isError, refetch, ...paging };
}

/** The transaction detail screen: the category lookup plus the feed/taxonomy load status for its
 *  cache-first spinner/error. The row itself comes from useTransactionResolver. No search query,
 *  no balances — the screen shows neither. */
export function useTransactionDetailScreenData() {
  const authed = useIsAuthed();
  const feedQuery = useTransactionsFeedQuery(authed);
  const { categoriesQuery, category } = useCategoryLookup(authed);
  const { isLoading, isError, refetch } = useCombineScreenQueries([feedQuery, categoriesQuery]);
  return { category, isLoading, isError, refetch };
}

// --- the category drill-in screen's composite view (WHIT-308, WHIT-342) -------
// app/category/[id].tsx feeds categoryTransactions(s, drillId): one category's (or the
// uncategorized bucket's) transactions for the selected cycle, fetched server-side over the
// SAME window as the /breakdown card (useCategoryCycleTransactionsQuery) — not the 7-day feed,
// which under-counted a longer cycle and returned nothing for last cycle (WHIT-342). The
// server owns the window now, so no pay-cycle query / payCycleError here. No balances query.
export interface CategoryTransactionsScreenData {
  transactions: Transaction[];
  category: (id: string | null) => Category | undefined;
  // WHIT-374: has the category taxonomy loaded at least once? The drill-in renders labels, icons
  // and the income-vs-spend sign off `category(id)`, so the screen must wait for this before
  // showing the detail — otherwise a cold taxonomy (transactions in, categories still in flight)
  // renders an income drill as "Spent $0" with grey rows until it warms. Stays true across a
  // background refetch (TanStack retains last-good data), so it only gates the never-loaded case.
  categoriesReady: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
  refetchStale: () => void;
}
export function useCategoryTransactionsScreenData(categoryId: string, cycle: number, range?: DateRange): CategoryTransactionsScreenData {
  const authed = useIsAuthed();
  const categoryTransactionsQuery = useCategoryCycleTransactionsQuery(categoryId, cycle, authed, range);
  const { categoriesQuery, category } = useCategoryLookup(authed);

  const status = useCombineScreenQueries([categoryTransactionsQuery, categoriesQuery]);

  return {
    transactions: categoryTransactionsQuery.data ?? [],
    category,
    categoriesReady: categoriesQuery.data !== undefined,
    ...status,
  };
}

// --- the Settings screen's composite view (WHIT-191a) ------------------------
export interface SettingsScreenData {
  categoriesCount: number;
  loanReady: boolean; // whether loan facts are fully filled in ("Edit" vs "Set up")
  // WHIT-198: per-row first-load failures. `firstLoadError` (not the aggregate isError) so a
  // background-refetch failure over a cached count/facts keeps the last-good value — only a
  // NEVER-loaded read surfaces "—" + retry, instead of a misleading "0" / "Set up".
  categoriesError: boolean;
  loanReadyError: boolean;
  isLoading: boolean; // first load, nothing cached → show "…" instead of a misleading "0"
  isError: boolean;
  refetch: () => Promise<unknown>;
  refetchStale: () => void;
}

/**
 * The two Settings rows that read server data — the categories count and whether loan
 * facts are set. The rules count and pay-cycle name come from their own hooks, so they
 * don't join this composite's loading state.
 */
export function useSettingsScreenData(): SettingsScreenData {
  const authed = useIsAuthed();
  const categoriesQuery = useCategoriesQuery(authed);
  const loanFactsQuery = useLoanFactsQuery(authed);

  const status = useCombineScreenQueries([categoriesQuery, loanFactsQuery]);

  return {
    categoriesCount: categoriesQuery.data?.length ?? 0,
    loanReady: loanFactsQuery.data ? loanFactsReady(loanFactsQuery.data) : false,
    categoriesError: firstLoadError(categoriesQuery),
    loanReadyError: firstLoadError(loanFactsQuery),
    ...status,
  };
}

// --- the Rules screen's composite view (WHIT-195) ----------------------------
export interface RulesScreenData {
  rules: Rule[];
  isLoading: boolean; // first load, nothing cached yet → spinner
  isError: boolean; // the read failed after retries → inline retry
  // WHIT-198: first-load failure (nothing cached) — lets the Settings rules row show "—" rather
  // than a misleading "0", cache-first like categoriesError/loanReadyError.
  rulesError: boolean;
  refetch: () => Promise<unknown>; // force a refresh (the inline Retry button)
  refetchStale: () => void; // focus refresh — only refetches when stale
}

/**
 * The Rules screen's data — just the categorisation rules. The category taxonomy that
 * labels and groups each rule is read separately via useCategories(), so a categories
 * outage/cold-load degrades gracefully (rules collapse under one "Uncategorized" header
 * until the taxonomy loads) rather than erroring the whole screen.
 */
export function useRulesScreenData(): RulesScreenData {
  const authed = useIsAuthed();
  const rulesQuery = useRulesQuery(authed);

  const status = useCombineScreenQueries([rulesQuery]);

  return {
    rules: rulesQuery.data ?? [],
    rulesError: firstLoadError(rulesQuery),
    ...status,
  };
}

// --- the Goals hub's composite view (WHIT-233) -------------------------------
// A frozen empty array for the not-yet-loaded case, so `goals` keeps a STABLE identity
// across renders while the query is cold — a fresh `?? []` each render would re-fire every
// consumer's `[goals]`-keyed memo/effect on every redraw (the WHIT-244 trap).
const EMPTY_GOALS: GoalRecord[] = [];

export interface GoalsScreenData {
  goals: GoalRecord[];
  payCycle: PayCycle; // for the per-goal pace math (balanceGoalView needs the cycle)
  // Resolve a SYNCED goal's live SIGNED balance (AccountBalance.amount) by its account id;
  // null when that account isn't in the balances payload yet (unpolled) or the balances read
  // hasn't landed. Feeds balanceGoalView's `balance` input.
  balanceFor: (accountId: string | null | undefined) => number | null;
  loanFacts: LoanFacts; // the mortgage summary card (WHIT-233 keeps the mortgage as one card)
  homeLoan: HomeLoanState;
  homeLoanLoaded: boolean; // WHIT-821: loaded with a null balance = no home loan account in the feed
  // The mortgage summary card's OWN first-load error, kept separate from the aggregate so a
  // mortgage hiccup shows the card's "—" + retry, never blanks the goals list.
  mortgageError: boolean;
  payCycleError: boolean; // WHIT-72: first-load pay-cycle failure → the goal page's pace can't be trusted
  // WHIT-747: the mortgage's saved milestone plan, for the celebration. Secondary, like the
  // mortgage reads; `milestonesLoaded` lets the celebration wait for it.
  milestones: MilestoneRecord[];
  milestonesLoaded: boolean;
  // The goals list has really arrived (not the empty stand-in), so the celebration can't mistake
  // "not loaded" for "no goals" and wipe its saved copy.
  goalsLoaded: boolean;
  isLoading: boolean; // first load, nothing cached yet → spinner
  isError: boolean; // a PRIMARY read failed after retries → inline retry
  refetch: () => Promise<unknown>; // force a refresh (inline Retry / pull-to-refresh)
  refetchStale: () => void; // focus refresh — only refetches stale queries
}

/**
 * Everything the Goals hub reads: the user's goals, the pay cycle (the pace math needs it),
 * a live-balance lookup for synced goals, and the mortgage summary (kept as one card this
 * card). isLoading/isError come ONLY from the two PRIMARY reads — the goals list + pay cycle,
 * which the screen genuinely can't render without. Account balances and the mortgage reads
 * are SECONDARY (WHIT-212 pattern): a hiccup there degrades one card ("—" + its own retry),
 * never blanks the whole hub — so they're kept out of the primary loading/error status.
 */
export function useGoalsScreenData(): GoalsScreenData {
  const authed = useIsAuthed();
  const goalsQuery = useGoalsQuery(authed);
  const payCycleQuery = usePayCycleQuery(authed);
  const balancesQuery = useAccountBalancesQuery(authed);
  const homeLoanQuery = useHomeLoanQuery(authed);
  const loanFactsQuery = useLoanFactsQuery(authed);
  const milestonesQuery = useMilestonesQuery(authed);

  // account_id → live SIGNED balance. Secondary data: a balances failure/empty just means a
  // synced card shows "—", so it must NOT gate the screen's loading/error status.
  const byAccount = useMemo(
    () => new Map((balancesQuery.data ?? []).map((b) => [b.account_id, b.amount])),
    [balancesQuery.data],
  );
  const balanceFor = useCallback(
    (accountId: string | null | undefined) => (accountId == null ? null : byAccount.get(accountId) ?? null),
    [byAccount],
  );

  // Retry / pull-to-refresh fire EVERY read (incl. the secondary balances + mortgage summary)
  // so a pull refreshes the whole hub. But isLoading/isError below come from only the two
  // PRIMARY reads, so this can't be a straight `...status` spread like the other composites.
  const combined = useCombineScreenQueries([goalsQuery, payCycleQuery, balancesQuery, homeLoanQuery, loanFactsQuery, milestonesQuery]);

  return {
    goals: goalsQuery.data ?? EMPTY_GOALS,
    payCycle: payCycleQuery.data ?? DEFAULT_PAY_CYCLE,
    balanceFor,
    loanFacts: loanFactsQuery.data ?? EMPTY_LOAN_FACTS,
    homeLoan: homeLoanQuery.data ?? EMPTY_HOME_LOAN,
    homeLoanLoaded: homeLoanQuery.data !== undefined,
    // firstLoadError (not bare .isError, like homeLoanError in useGoalScreenData): a cached
    // balance — real OR a genuine "not polled yet" null — survives a failed background
    // refetch as honest waiting copy; only a NEVER-loaded read flags the card's error.
    mortgageError: firstLoadError(homeLoanQuery),
    payCycleError: firstLoadError(payCycleQuery),
    milestones: milestonesQuery.data ?? EMPTY_MILESTONES,
    milestonesLoaded: !milestonesQuery.isLoading,
    goalsLoaded: goalsQuery.isSuccess,
    isLoading: goalsQuery.isLoading || payCycleQuery.isLoading,
    isError: goalsQuery.isError || payCycleQuery.isError,
    refetch: combined.refetch,
    refetchStale: combined.refetchStale,
  };
}

// --- the Goal tab + milestone screen's composite view (WHIT-197) -------------
// The all-null defaults the selectors see before the reads resolve — same "unset"
// shapes the old store seeded, so goalView/milestoneView/lastRepaymentView render
// their "—"/"set this up"/empty states rather than crashing on undefined.
const EMPTY_HOME_LOAN: HomeLoanState = { balance: null, asOf: null };
const EMPTY_REPAYMENT: Repayment = { amount: null, date: null, principal: null, interest: null };
// A frozen empty array for the not-yet-loaded / unset case, so `milestones` keeps a STABLE
// identity across renders while the query is cold (the WHIT-244 trap). An empty list means
// "no saved plan" — milestoneView yields an empty view (hasPlan:false); there is no default.
const EMPTY_MILESTONES: MilestoneRecord[] = [];

// ABU-64: the home loan's payoff line for its Accounts card. Secondary data: loading or a failed
// read just gives null (the card shows its fallback).
export function useHomeLoanProgress(enabled: boolean): string | null {
  const on = useIsAuthed() && enabled;
  const homeLoanQuery = useHomeLoanQuery(on);
  const loanFactsQuery = useLoanFactsQuery(on);
  const milestonesQuery = useMilestonesQuery(on);
  return homeLoanProgressLine({
    loanFacts: loanFactsQuery.data ?? EMPTY_LOAN_FACTS,
    homeLoan: homeLoanQuery.data ?? EMPTY_HOME_LOAN,
    milestones: milestonesQuery.data ?? EMPTY_MILESTONES,
  });
}

export interface GoalScreenData {
  loanFacts: LoanFacts;
  homeLoan: HomeLoanState;
  homeLoanLoaded: boolean; // WHIT-821: loaded with a null balance = no home loan account in the feed
  repayment: Repayment;
  // The user's saved milestone plan (WHIT-367). SECONDARY data, deliberately kept OUT of the
  // loading/error status below, so a milestones failure never blanks or errors the balance hero.
  // Empty [] → milestoneView yields an empty view (hasPlan:false); there is no built-in default.
  milestones: MilestoneRecord[];
  milestonesLoaded: boolean;
  milestonesError: boolean;
  refetchMilestones: () => void;
  isLoading: boolean; // first load, nothing cached yet
  isError: boolean; // ANY of the three reads failed after retries
  // The home-loan balance read's OWN error, kept separate from the aggregate: the Goal +
  // milestone "Couldn't load your balance" heroes must key on this, NOT isError — a
  // repayment/loanFacts failure has nothing to do with the balance and must not masquerade
  // as a balance error (plan-critic #1). firstLoadError (isError with NOTHING cached), like
  // repaymentError: a balance that once loaded (even a legitimately NULL "not polled yet"
  // success) then hit a failed refetch keeps its cached value — the honest render is the
  // waiting copy, not "couldn't load". Only a never-loaded read flags an error (WHIT-121).
  homeLoanError: boolean;
  // The last-repayment read's OWN error, likewise kept separate from the aggregate
  // (WHIT-121). Without it a failed repayment fetch falls back to EMPTY_REPAYMENT and the
  // Goal card shows its "No repayment on record yet" empty state — falsely telling a user
  // with a repayment they have none. The card keys its error+Retry affordance on this.
  // This is firstLoadError (isError with NOTHING cached), NOT a bare .isError like
  // homeLoanError: a repayment that once loaded EMPTY (a user who genuinely has none) then
  // hits a failed background refetch retains its cached empty value — the honest render
  // there is the empty state, not "couldn't load". A first-load failure (never any data) is
  // the only case with nothing truthful to show, so it's the only one that flags an error.
  // (homeLoanError uses the same firstLoadError rule — see above.)
  repaymentError: boolean;
  // WHIT-819: loanFacts falls back to EMPTY_LOAN_FACTS while loading or after a failure, so
  // "not set up" is only real once the facts have resolved (loanFactsLoaded). loanFactsError
  // is the facts read's own first-load failure, the same firstLoadError rule as above.
  loanFactsLoaded: boolean;
  loanFactsError: boolean;
  refetch: () => Promise<unknown>; // force a refresh (the inline Retry buttons, and the pull)
  refetchStale: () => void;
}

/**
 * Everything the Goal tab + milestone screen read from the server — the live home-loan
 * balance, the last repayment, and the user's loan facts — assembled from the auth-gated
 * queries. The payoff/equity math (goalView/paydownView/milestoneView) is unchanged; it
 * just reads these.
 */
export function useGoalScreenData(): GoalScreenData {
  const authed = useIsAuthed();
  const homeLoanQuery = useHomeLoanQuery(authed);
  const repaymentQuery = useRepaymentQuery(authed);
  const loanFactsQuery = useLoanFactsQuery(authed);
  const milestonesQuery = useMilestonesQuery(authed);

  // milestones is SECONDARY and stays OUT of the combined status (like accountBalances vs its
  // composite): a milestones failure must never blank/spin the balance hero — the milestones
  // card shows its own error via milestonesError (WHIT-823). The editor (WHIT-377) saves via
  // saveMilestones, which invalidates ['milestones'] to refresh, so leaving it out of refetch
  // costs nothing.
  const status = useCombineScreenQueries([homeLoanQuery, repaymentQuery, loanFactsQuery]);

  return {
    loanFacts: loanFactsQuery.data ?? EMPTY_LOAN_FACTS,
    homeLoan: homeLoanQuery.data ?? EMPTY_HOME_LOAN,
    homeLoanLoaded: homeLoanQuery.data !== undefined,
    repayment: repaymentQuery.data ?? EMPTY_REPAYMENT,
    milestones: milestonesQuery.data ?? EMPTY_MILESTONES,
    // homeLoanError: the balance read's OWN error, kept separate from the aggregate so the
    // Goal + milestone "Couldn't load your balance" heroes key on it, not a repayment/facts
    // failure. firstLoadError (WHIT-121): a cached balance — real OR a legitimately-null "not
    // polled yet" success — survives a failed background refetch as the honest waiting copy,
    // never a false error; only a never-loaded read flags one.
    homeLoanError: firstLoadError(homeLoanQuery),
    // repaymentError: the last-repayment read's OWN error (WHIT-121), so the Goal card's
    // error+Retry keys on it, not a balance/facts failure. firstLoadError (not bare .isError):
    // only a never-loaded read flags an error, so a cached repayment — real OR genuinely empty
    // — survives a failed background refetch and renders its honest last-good state.
    repaymentError: firstLoadError(repaymentQuery),
    loanFactsLoaded: loanFactsQuery.data !== undefined,
    loanFactsError: firstLoadError(loanFactsQuery),
    milestonesLoaded: milestonesQuery.data !== undefined,
    milestonesError: firstLoadError(milestonesQuery),
    refetchMilestones: () => { milestonesQuery.refetch(); },
    ...status,
  };
}
