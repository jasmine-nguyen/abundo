import { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { C, FONT, tint, PRESSED, fmtExact, fmtSignedExact } from '../../src/theme';
import { Glyph } from '../../src/icons';
import { transactionGroups, transactionMatchesSearch, transactionMatchesFilters, hasTransactionFilters, NO_TRANSACTION_FILTERS, accountSummaries, countUncategorized, unionById, useAppContext, mergeTag, SEARCH_QUERY_MAX_LEN, TAG_MAX_COUNT, TAG_MAX_LEN } from '../../src/context';
import { useTransactionsScreenData, useUncategorizedCount, useUncategorizedMerchants } from '../../src/queries';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { syncBankTransactions } from '../../src/api';
import { useDebouncedValue } from '../../src/hooks/useDebouncedValue';
import { ScrollChromeHeader, ASK_BUTTON_BOTTOM_CLEARANCE } from '../../src/motion/ScrollChromeHeader';
import { TransactionRow } from '../../src/components/TransactionRow';
import { ListStates, StaleDataLine } from '../../src/components/ListStates';
import { EmptyState } from '../../src/components/EmptyState';
import { DayHeading } from '../../src/components/DayHeading';
import { TransactionFilterChips } from '../../src/components/TransactionFilterChips';
import { LoadMoreButton } from '../../src/components/LoadMoreButton';
import { SegmentedControl } from '../../src/components/SegmentedControl';
import { SearchField } from '../../src/components/SearchField';
import { useFirstFilingSeen } from '../../src/hooks/useFirstFilingSeen';
import { HeaderTextButton } from '../../src/components/ui';
import { toggleIn } from '../../src/setutil';
import { TwoPane } from '../../src/components/TwoPane';
import { useOpenDetail } from '../../src/hooks/useOpenDetail';
import { TransactionDetailView } from '../../src/screens/TransactionDetailView';
import type { Transaction } from '../../src/types';
import type { TransactionFilters } from '../../src/api';

const detailHref = (transaction: Transaction) => `/transaction/${transaction.transaction_id}`;

type Tab = 'all' | 'uncategorized';

// WHIT-576: how long typing must pause before the full-history search asks the server.
const SEARCH_DEBOUNCE_MS = 300;

// ABU-139: start loading the next page when the list is within this many screen-heights of its end.
const END_REACHED_THRESHOLD = 1;

// The selected tab's soft tint — the Insights cycle toggle's recipe (DESIGN.md › Segmented control).
const TAB_TINT = tint(C.accentAlt, 0.16);

// A query of only `$` / `,` matches every row locally, so asking the server would just return the
// newest few hundred rows of everything.
function needsServerSearch(query: string): boolean {
  return query.replace(/[$,]/g, '').trim() !== '';
}

export default function Transactions() {
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  // ABU-139: the account and date chips. They stay set across a tab change.
  const [filters, setFilters] = useState<TransactionFilters>(NO_TRANSACTION_FILTERS);
  const filtersOn = hasTransactionFilters(filters);
  const query = search.trim();
  // WHIT-576: the box searches ALL history on the server once typing pauses; until the server
  // answers, the loaded rows (and the previous answer) filter instantly by the live text below.
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const serverQuery = needsServerSearch(debouncedQuery) ? debouncedQuery : '';
  const insets = useSafeAreaInsets();
  const pagePadding = usePageSidePadding();
  const { openMultiPicker, applyEditToMany, showToast, sheet, setSheet, pendingUncategorizedSelect, clearUncategorizedSelect } = useAppContext();
  // WHIT-846: the Uncategorised hint hides for good once the user reaches a category pick's
  // confirm step (one charge, a selection, or File by shop).
  const { seen: firstFilingSeen, markSeen: markFirstFilingSeen } = useFirstFilingSeen();
  const sheetMode = sheet?.mode;
  useEffect(() => {
    if (firstFilingSeen !== false) return;
    if (sheetMode === 'confirm' || sheetMode === 'confirmMany' || sheetMode === 'fileByShopConfirm') markFirstFilingSeen();
  }, [sheetMode, firstFilingSeen, markFirstFilingSeen]);
  // WHIT-190a: transactions now come from the cached, auth-gated query layer — an all-accounts
  // cursor feed, so `loadMore` pages older history in and `hasMore` is false at end-of-history.
  const { transactions, category, isLoading, isError, error, refreshError, updatedAt, bankSynced, refetch, refetchStale, refetchList, refreshLiveBalances, hasMore, loadMore, isLoadingMore, loadMoreFailed, search: serverSearch } = useTransactionsScreenData(tab, serverQuery, filters);
  useFocusEffect(useCallback(() => { refetchStale(); }, [refetchStale]));

  // WHIT-291: multi-select re-categorise. `selectionMode` swaps the rows for checkboxes; `selected`
  // holds the chosen ids. Exiting (Cancel, tab switch) clears the set. Tapping "Re-categorise"
  // captures the ids into the picker sheet (openMultiPicker) and leaves selection mode — cancelling
  // the picker returns to the normal list.
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // ABU-139: bulk Tag types its tag into the action bar; null while the bar shows its buttons.
  const [bulkTag, setBulkTag] = useState<string | null>(null);
  const exitSelection = useCallback(() => { setSelectionMode(false); setSelected(new Set()); setBulkTag(null); }, []);
  const toggleSelect = useCallback((id: string) => setSelected((prev) => toggleIn(prev, id)), []);
  // Switching between All and Uncategorized leaves selection mode, so a selection never
  // straddles a filter the user can no longer see.
  const changeTab = useCallback((t: Tab) => { setTab(t); exitSelection(); }, [exitSelection]);
  // WHIT-544: the "File by shop" leftover sheet asks (via the shared flag) to jump the user
  // straight into the Uncategorized list's multi-select. Set tab + selection mode DIRECTLY, not
  // via changeTab — changeTab calls exitSelection(), which would wipe the mode we're turning on.
  // Clear the flag in the same commit so a later normal visit doesn't re-arm selection.
  useEffect(() => {
    if (!pendingUncategorizedSelect) return;
    setTab('uncategorized');
    setSelectionMode(true);
    setSearch('');
    setFilters(NO_TRANSACTION_FILTERS);
    clearUncategorizedSelect();
  }, [pendingUncategorizedSelect, clearUncategorizedSelect]);

  const view = { transactions, category };
  // WHIT-501: the badge / dot / "All caught up" now reflect the WHOLE history via the server tally,
  // not just the loaded pages. `serverCount` is undefined while loading/errored, so we fall back to
  // the loaded-page count — never to 0, which would flash a false "All caught up".
  const serverCount = useUncategorizedCount();
  const localUncategorized = countUncategorized(view);
  // Badge headline: the server's whole-history number once resolved, else the loaded-page count.
  // `??` uses a resolved 0 (0 isn't nullish); it only falls through to local while serverCount is undefined.
  const uncategorizedCount = serverCount ?? localUncategorized;
  // WHIT-517: the shops (merchant groups) behind unfiled charges, for the "File by shop" button.
  // `groups` is undefined while loading/errored, so the button only shows once we KNOW there is at
  // least one rule-able shop — a filing session that has cleared them all hides it, like the count.
  // WHIT-552: only run the heavy whole-history walk when the count says there's a backlog — a
  // caught-up user skips it. Same `uncategorizedCount > 0` the button gate below reads, so the
  // fetch and the button can't disagree.
  const { merchants } = useUncategorizedMerchants(uncategorizedCount > 0);
  // "All caught up" is the strong "every transaction is filed" claim — true ONLY on a RESOLVED server
  // 0, never during loading/error (undefined). Named once so the empty state and the two controls it
  // must exclude (search-no-results, Load More) can't drift.
  const allCaughtUp = tab === 'uncategorized' && serverCount === 0;
  // WHIT-576: once the server has answered THIS query, its full-history matches are the list.
  // Before that, show the loaded rows plus the previous answer. Either way the live text filters
  // them (before grouping), so typing narrows instantly and a just-re-filed row drops out.
  // ABU-139: a filter on its own also asks the server, which filters all of history.
  const searchingServer = needsServerSearch(query) || filtersOn;
  const searchAnswered = searchingServer && debouncedQuery === query && serverSearch.answered;
  const searchFailed = searchingServer && debouncedQuery === query && serverSearch.isError;
  const searchPending = searchingServer && !searchAnswered && !searchFailed;
  let listSource = transactions;
  if (searchAnswered) listSource = serverSearch.results;
  else if (searchingServer) listSource = unionById([transactions, serverSearch.results]);
  const searched = query || filtersOn
    ? listSource.filter((t) => transactionMatchesFilters(t, filters) && transactionMatchesSearch({ category }, t, query))
    : listSource;
  const groups = transactionGroups({ transactions: searched, category }, tab === 'uncategorized' ? 'uncategorized' : 'all');

  const showError = isError && transactions.length === 0;
  const showSpinner = !showError && isLoading && transactions.length === 0;
  // WHIT-848: "N matches · ±$X" for an answered search. A complete answer sums the rows shown, so
  // it always agrees with the list; a cut-off one uses the server's figures over every match.
  const shownMatches = groups.flatMap((g) => g.items);
  let matchCount = shownMatches.length;
  let matchTotal = shownMatches.reduce((sum, t) => sum + Math.round((t.amount || 0) * 100), 0) / 100;
  if (serverSearch.truncated) {
    matchCount = serverSearch.matchCount;
    matchTotal = serverSearch.matchTotal;
  }
  // Only act on selected rows still on screen — a background refetch can evict a selected charge,
  // and a search narrowed after selecting hides some. Search results count too (ABU-139): an
  // answered search lists older charges the feed never loaded.
  const selectedRows = shownMatches.filter((t) => selected.has(t.transaction_id));
  const selectedIds = selectedRows.map((t) => t.transaction_id);
  const allShownSelected = shownMatches.length > 0 && selectedRows.length === shownMatches.length;
  const allExcluded = selectedRows.length > 0 && selectedRows.every((t) => t.budget_excluded);
  const onSelectAll = () => {
    setSelected(allShownSelected ? new Set() : new Set(shownMatches.map((t) => t.transaction_id)));
  };
  const onRecategorize = () => {
    openMultiPicker(selectedIds);
    exitSelection();
  };
  const onExclude = () => {
    applyEditToMany(selectedIds, () => ({ budget_excluded: !allExcluded }));
    exitSelection();
  };
  const onTag = () => {
    const tag = (bulkTag ?? '').trim();
    if (!tag) return;
    const tagged = selectedRows.filter((t) => mergeTag(t.tags, tag)).length;
    const atLimit = selectedRows.filter((t) => (t.tags?.length ?? 0) >= TAG_MAX_COUNT).length;
    applyEditToMany(selectedIds, (t) => {
      const tags = mergeTag(t.tags, tag);
      return tags && { tags };
    });
    let message = `Tagged ${tagged} ${tagged === 1 ? 'transaction' : 'transactions'} “${tag}”.`;
    if (atLimit > 0) message += ` ${atLimit} already had ${TAG_MAX_COUNT} tags.`;
    showToast(message);
    exitSelection();
  };
  const showMatchSummary =!showSpinner && !showError && searchAnswered && matchCount > 0;
  const matchSummary = `${matchCount} ${matchCount === 1 ? 'match' : 'matches'} · ${matchTotal > 0 ? '+' + fmtExact(matchTotal) : fmtSignedExact(matchTotal)}`;
  // The uncategorized feed is paged: when the badge says there ARE unfiled charges but none are
  // in the loaded pages yet, they sit deeper in history (a "Load More" away) — or a cross-device
  // re-tag left the badge briefly ahead of the list. Either way, show an explanatory state instead
  // of a bare, unexplained blank tab. Gated so it never competes with the search-no-results,
  // "All caught up", or cold-load states. `hasMore` distinguishes "keep loading" from "pull to
  // refresh"; the `serverCount > 0` arm covers the stale-badge skew when there are no more pages.
  const showUncategorizedMore = tab === 'uncategorized' && !allCaughtUp && groups.length === 0
    && !searchingServer && !showSpinner && !showError && (hasMore || (serverCount ?? 0) > 0);
  // Pull-to-refresh (WHIT-489: shared hook): refresh the visible list AND fetch fresh account
  // balances live from the bank, with the WHIT-363 stuck-spinner invariant owned in one place.
  // The other screens (budgets, loan, rules, pay-cycle) refresh themselves on focus via their
  // own queries — pull doesn't reload the whole app.
  const { pulling, onRefresh } = usePullToRefresh(refetchList, refreshLiveBalances, showToast, undefined, syncBankTransactions);

  // Scroll-to-hide chrome + the floating header now live in the shared ScrollChromeHeader
  // wrapper (WHIT-199). This screen passes its own refreshing/onRefresh; the wrapper builds the
  // spinner and offsets it below the header (WHIT-211 — otherwise it draws behind the header).
  // WHIT-291: a "Select" button enters selection mode; it becomes "Cancel" while selecting.
  const headerRight = selectionMode ? (
    <HeaderTextButton label="Cancel" onPress={exitSelection} />
  ) : (
    <HeaderTextButton label="Select" onPress={() => setSelectionMode(true)} />
  );

  // Pages older history in via the feed cursor as the list nears its end (ABU-139: replaces the
  // Load More tap). Not at end-of-history, while the cold-load spinner / error own the screen, on
  // the "all caught up" state, or during a search (WHIT-576: the server already searched it all).
  // After a failed page it waits for the Retry tap, so a dead connection can't re-ask in a loop.
  const canLoadOlder = !showSpinner && !showError && hasMore && !allCaughtUp && !searchingServer;
  const loadOlder = () => {
    if (!canLoadOlder || isLoadingMore || loadMoreFailed) return;
    loadMore();
  };

  const freshnessLine = !searchingServer && !showSpinner && !showError
    ? <StaleDataLine idPrefix="transactions" error={refreshError} updatedAt={updatedAt} showUpdated bankSynced={bankSynced} />
    : null;

  // ABU-100: the rows go through the header's on-screen-only list. The controls above them are the
  // list's header (children) and these states below them its footer.
  const sections = showSpinner || showError ? [] : groups.map((g) => ({ key: g.label, dayTotal: g.dayTotal, data: g.items }));
  const renderSectionHeader = useCallback(({ section }: { section: { key: string; dayTotal: string | null } }) => (
    <View style={{ marginTop: 18 }}>
      <DayHeading label={section.key} dayTotal={section.dayTotal} />
    </View>
  ), []);
  // ABU-110: on a wide screen a row's detail opens in the pane beside the list.
  const pane = useOpenDetail(detailHref);
  const paneId = pane.selected?.transaction_id;
  const renderItem = useCallback(({ item }: { item: Transaction }) => (
    <TransactionRow
      t={item}
      category={category}
      selectable={selectionMode}
      selected={selectionMode ? selected.has(item.transaction_id) : item.transaction_id === paneId}
      onToggleSelect={toggleSelect}
      onOpen={pane.open}
    />
  ), [category, selectionMode, selected, toggleSelect, paneId, pane.open]);

  const footer = (
    <>
        {!showSpinner && !showError && searchPending && (
          <View testID="transactions-searching" style={styles.searchStatus}>
            <ActivityIndicator color={C.accent} />
            <Text style={styles.searchStatusText}>Searching your full history…</Text>
          </View>
        )}

        {!showSpinner && !showError && searchFailed && (
          <View testID="transactions-search-error" style={styles.searchStatus}>
            <Text style={styles.searchStatusText}>Couldn't search your full history.</Text>
            <Pressable onPress={serverSearch.retry} hitSlop={8} accessibilityRole="button" accessibilityLabel="Retry searching your full history">
              <Text style={styles.searchRetry}>Retry</Text>
            </Pressable>
          </View>
        )}

        {!showSpinner && !showError && searchAnswered && serverSearch.truncated && (
          <Text testID="transactions-search-truncated" style={styles.searchStatusText}>
            Showing the newest {serverSearch.results.length} matches — refine your search to see older ones.
          </Text>
        )}

        {/* Search returned nothing on this tab (the "all caught up" state below still owns the
            genuinely-empty uncategorized case, so don't double up on it). WHIT-576: only once the
            server has searched ALL history — never while it's still looking or after it failed. */}
        {!showSpinner && !showError && searchAnswered && groups.length === 0 && !allCaughtUp && (
          <EmptyState
            testID="transactions-no-results"
            icon={<Glyph name="search" size={30} color={C.textDim} />}
            iconBackground={C.neutralWash}
            title="No matches"
            sub={query ? <>No transactions match “{query}”.</> : 'No matches for these filters.'}
          />
        )}

        {/* WHIT-501: also require the tab to be genuinely empty (`groups.length === 0`). `allCaughtUp`
            is the WHOLE-history "server says 0" signal, which can briefly disagree with the loaded
            rows — a cross-device or server-side re-tag drops the server count to 0 while the feed
            cache (never invalidated on that path) still holds those rows. Without this gate the screen
            would show "Every transaction is categorised" ABOVE a visible list of uncategorized rows. */}
        {allCaughtUp && groups.length === 0 && !showSpinner && !showError && (
          <EmptyState
            icon={<Glyph name="check" size={32} color={C.good} />}
            title="All caught up"
            sub="All filed. Rules handle new ones."
          />
        )}

        {/* Paged uncategorized feed: the badge says there are unfiled charges but none are in the
            loaded pages — they're deeper in history (Load More below), or a cross-device re-tag
            left the badge briefly ahead. Explain it rather than showing a blank tab. */}
        {showUncategorizedMore && (
          <EmptyState
            testID="transactions-uncategorized-more"
            icon={<Glyph name="search" size={30} color={C.accentSoft} />}
            title={hasMore ? 'More to load' : 'Nothing to show yet'}
            sub={hasMore
              ? 'Older unfiled charges. Loading them…'
              : 'Pull down to refresh this list.'}
          />
        )}

        {/* ABU-139: older history loads as the list nears its end (loadOlder); this shows while it does. */}
        {canLoadOlder && isLoadingMore && (
          <ActivityIndicator testID="transactions-loading-more" color={C.accent} style={styles.loadingMore} />
        )}
        {canLoadOlder && !isLoadingMore && loadMoreFailed && (
          <LoadMoreButton testID="transactions-load-more" onPress={loadMore} loading={false} accessibilityLabel="Retry loading older transactions" />
        )}
    </>
  );

  const list = (
    <View style={{ flex: 1 }}>
    <ScrollChromeHeader
      title="Transactions"
      subtitle={freshnessLine}
      right={headerRight}
      contentContainerStyle={selectionMode ? styles.contentWithBar : undefined}
      keyboardShouldPersistTaps="handled"
      // WHIT-363: the pull spinner shows only for a user pull (`pulling`), cleared when that
      // pull's fetch ends — so the silent on-focus/background refetch never raises it. The
      // `length > 0` guard stops a pull during the cold-load window from double-spinning with
      // the inline loading spinner (showSpinner), which owns the empty first-load state.
      // `showUncategorizedMore` is the ONE empty-list state that invites a pull ("pull down to
      // refresh"), so let the spinner show there too — otherwise the instruction gives no feedback.
      // (It requires !showSpinner, so it can never re-introduce the cold-load double-spin.)
      refreshing={pulling && (listSource.length > 0 || showUncategorizedMore)}
      onRefresh={onRefresh}
      sections={sections}
      renderItem={renderItem}
      renderSectionHeader={renderSectionHeader}
      keyExtractor={(t) => t.transaction_id}
      footer={footer}
      onEndReached={loadOlder}
      onEndReachedThreshold={END_REACHED_THRESHOLD}
    >
        <SegmentedControl
          value={tab}
          onChange={changeTab}
          options={[
            { value: 'all', label: 'All', testID: 'tab-all', activeTint: TAB_TINT, activeTextColor: C.accentSoft },
            { value: 'uncategorized', label: 'Uncategorised', testID: 'tab-uncategorized', activeTint: TAB_TINT, activeTextColor: C.accentSoft, badge: uncategorizedCount },
          ]}
        />

        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder="Search transactions"
          accessibilityLabel="Search transactions"
          maxLength={SEARCH_QUERY_MAX_LEN}
        />

        <TransactionFilterChips filters={filters} onChange={setFilters} accounts={accountSummaries({ transactions }, filters.account ? [filters.account] : [])} />

        {showMatchSummary && (
          <Text testID="transactions-search-summary" style={[styles.searchStatusText, styles.searchSummary]}>{matchSummary}</Text>
        )}

        {tab === 'uncategorized' && localUncategorized > 0 && !selectionMode && firstFilingSeen === false && (
          <View style={styles.hint}>
            <Glyph name="star" size={18} color={C.accentSoft} />
            <Text style={styles.hintText}>
              Tap a transaction to categorise it — and choose whether the call applies to{' '}
              <Text style={styles.hintBold}>just that one</Text> or <Text style={styles.hintBold}>every charge</Text> from that merchant.
            </Text>
          </View>
        )}

        {/* WHIT-517: the rest of the backlog — shops with NO rule yet. "Apply my rules" can't touch
            them (nothing covers them); this opens the shop list to file them a shop at a time,
            minting a rule as it goes. Same visibility gate as "Apply my rules", plus it needs at
            least one rule-able shop (merchants.groups), so it hides once every shop is filed even
            while stray one-offs keep the count above zero. */}
        {tab === 'uncategorized' && !selectionMode && !showSpinner && !showError && uncategorizedCount > 0 && (merchants?.groups.length ?? 0) > 0 && (
          <Pressable
            testID="transactions-file-by-shop"
            onPress={() => setSheet({ mode: 'fileByShopList' })}
            accessibilityRole="button"
            accessibilityLabel="File your unfiled charges by shop"
            style={styles.fileByShop}
          >
            <Text style={styles.fileByShopText}>File by shop</Text>
          </Pressable>
        )}

        {/* WHIT-508: rules only run as a charge ARRIVES, so history never gets re-labelled. This
            sweeps it. Gated on the WHOLE-history count (the badge's number), not the loaded-page
            count: after a capped run the loaded page can be empty while hundreds remain deeper in
            history, and that is exactly when the link is still needed. Hidden behind the cold
            spinner and the load error like every other control on this screen. */}
        {tab === 'uncategorized' && !selectionMode && !showSpinner && !showError && uncategorizedCount > 0 && (
          <Pressable
            testID="transactions-apply-rules"
            onPress={() => setSheet({ mode: 'applyRules' })}
            accessibilityRole="button"
            accessibilityLabel="Apply my rules to your unfiled charges"
            style={({ pressed }) => [styles.applyRulesLink, pressed && PRESSED]}
          >
            <Text style={styles.applyRulesLinkText}>Apply my rules</Text>
          </Pressable>
        )}

        <ListStates
          showSpinner={showSpinner}
          showError={showError}
          idPrefix="transactions"
          errorText="Couldn't load your transactions."
          retryLabel="Retry loading your transactions"
          onRetry={refetch}
          error={error}
        />
    </ScrollChromeHeader>
    {/* WHIT-291: the selection action bar floats above the tab bar while selecting. ABU-139: the
        KeyboardAvoidingView lifts it above the keyboard so the bulk Tag field and its Add button
        stay visible (the same pattern as the Overlays sheets). */}
    {selectionMode && (
      <KeyboardAvoidingView style={styles.actionBarLift} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[styles.actionBar, pagePadding, { paddingBottom: insets.bottom + 12 }]}>
        <Text style={styles.actionCount}>{selectedIds.length} selected</Text>
        <ActionButton
          label={allShownSelected ? 'Clear' : `Select all (${shownMatches.length})`}
          accessibilityLabel={allShownSelected ? 'Clear the selection' : 'Select every transaction shown'}
          onPress={onSelectAll}
          disabled={shownMatches.length === 0}
        />
        {bulkTag === null ? (
          <>
            <ActionButton label="Re-categorise" accessibilityLabel="Re-categorise selected transactions" onPress={onRecategorize} disabled={selectedIds.length === 0} />
            <ActionButton
              label={allExcluded ? 'Include' : 'Exclude'}
              accessibilityLabel={allExcluded ? 'Count selected transactions in budgets' : 'Exclude selected transactions from budgets'}
              onPress={onExclude}
              disabled={selectedIds.length === 0}
            />
            <ActionButton label="Tag" accessibilityLabel="Tag selected transactions" onPress={() => setBulkTag('')} disabled={selectedIds.length === 0} />
          </>
        ) : (
          <View style={styles.tagRow}>
            <TextInput
              style={styles.tagInput}
              value={bulkTag}
              onChangeText={setBulkTag}
              onSubmitEditing={onTag}
              placeholder="Tag"
              placeholderTextColor={C.textDim}
              accessibilityLabel="Tag to add to the selected transactions"
              maxLength={TAG_MAX_LEN}
              autoFocus
              returnKeyType="done"
            />
            <ActionButton label="Add" accessibilityLabel="Add this tag" onPress={onTag} disabled={!bulkTag.trim()} />
          </View>
        )}
      </View>
      </KeyboardAvoidingView>
    )}
    </View>
  );

  return (
    <TwoPane
      list={list}
      detail={paneId && <TransactionDetailView key={paneId} id={paneId} onClose={pane.close} onOpenTransaction={pane.open} />}
      empty={<EmptyState icon={<Glyph name="search" size={30} color={C.textDim} />} iconBackground={C.neutralWash} title="Select a transaction" sub="Its details show here." />}
    />
  );
}

function ActionButton({ label, accessibilityLabel, onPress, disabled }: {
  label: string; accessibilityLabel: string; onPress: () => void; disabled: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.actionBtn, disabled && styles.actionBtnDisabled]}
    >
      <Text style={[styles.actionBtnText, disabled && styles.actionBtnTextDisabled]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // WHIT-291: header Select/Cancel button.
  // Extra bottom padding so the last rows can scroll clear of the floating action bar and the
  // Ask pill (card 609).
  contentWithBar: { paddingBottom: 108 + ASK_BUTTON_BOTTOM_CLEARANCE },
  // Wraps to a second row on a narrow screen (ABU-139: the count plus four actions).
  actionBarLift: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  actionBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 12, backgroundColor: C.sheet, borderTopWidth: 1, borderTopColor: C.hairline },
  actionCount: { fontFamily: FONT.body, fontSize: 14.5, fontWeight: '600', color: C.textMid },
  actionBtn: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 13, backgroundColor: C.accent },
  actionBtnDisabled: { backgroundColor: tint(C.accentAlt, 0.22) },
  actionBtnText: { fontFamily: FONT.body, fontSize: 14.5, fontWeight: '700', color: C.accentInk },
  actionBtnTextDisabled: { color: C.textDisabled },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1 },
  tagInput: { flex: 1, minWidth: 120, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, fontFamily: FONT.body, fontSize: 14, color: C.textBright },

  hint: { flexDirection: 'row', gap: 11, alignItems: 'flex-start', backgroundColor: tint(C.accentAlt, 0.1), borderWidth: 1, borderColor: tint(C.accentAlt, 0.22), borderRadius: 16, padding: 13, paddingHorizontal: 14, marginTop: 10 },
  hintText: { flex: 1, fontFamily: FONT.body, fontSize: 12.5, color: C.accentSofter, lineHeight: 18 },
  hintBold: { color: C.textBright, fontWeight: '700' },


  // WHIT-576: the full-history search's status line (searching / failed / cut off).
  searchStatus: { flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center', marginTop: 18, paddingVertical: 8 },
  searchStatusText: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, textAlign: 'center', marginTop: 12 },
  searchSummary: { color: C.textMid, fontWeight: '600' },
  loadingMore: { marginVertical: 18 },
  searchRetry: { fontFamily: FONT.body, fontSize: 13, fontWeight: '600', color: C.accentSoft, marginTop: 12 },

  // WHIT-517 / WHIT-846: filled accent — the tab's one main button.
  fileByShop: { marginTop: 10, paddingVertical: 12, borderRadius: 13, backgroundColor: C.accent, alignItems: 'center' },
  fileByShopText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.accentInk },
  // "Apply my rules" (WHIT-508): a quiet text link under File by shop.
  applyRulesLink: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  applyRulesLinkText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '600', color: C.accentSoft },
});
