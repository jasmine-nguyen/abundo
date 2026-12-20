import { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT, tint } from '../../src/theme';
import { writeFailureReason, writeFailureMessage, endSentence } from '../../src/apiError';
import { Icon } from '../../src/icons';
import { useAppContext, eligibleParents, eligibleChildren, categoryDepth, childCount, MAX_CATEGORY_DEPTH, MAX_CHILDREN_PER_CATEGORY } from '../../src/context';
import type { Bucket, Category } from '../../src/types';
import { useCategories } from '../../src/queries';
import { Header } from '../../src/components/Header';
import { useScrollEdge } from '../../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { DeleteLink, SwitchRow } from '../../src/components/ui';
import { CategoryFields } from '../../src/components/CategoryFields';
import { QuickCreateCategory } from '../../src/components/QuickCreateCategory';
import { useInFlightGuard } from '../../src/hooks/useInFlightGuard';
import { confirmDelete } from '../../src/confirmDelete';
import { useDiscardChangesGuard } from '../../src/hooks/useDiscardChangesGuard';

export default function CategoryEdit() {
  const s = useAppContext(); // saveCategory / deleteCategory writers stay on the store
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const { categoryId } = useLocalSearchParams<{ categoryId?: string }>();
  // WHIT-203: the prefill lookup reads the cached taxonomy.
  const { categories, category } = useCategories();
  const existing = categoryId ? category(categoryId) : undefined;

  // A sub must share its parent's bucket (server rule), never be its own ancestor, and never
  // nest under itself — the shared helper enforces all three. The picker itself lives in
  // CategoryFields, which recomputes the same eligible set from the in-form bucket (WHIT-239).
  const eligibleParent = (id: string | null, inBucket: Bucket) =>
    id !== null && eligibleParents(categories, categoryId ?? null, inBucket).some((c) => c.id === id) ? id : null;
  // The values the form opens with. Seeds the state, the re-seed and the unsaved-edits check.
  const seedValues = (category: Category | undefined) => ({
    name: category?.name ?? '',
    bucket: category?.bucket ?? ('Lifestyle' as Bucket),
    icon: category?.icon ?? 'coffee',
    parent: category ? eligibleParent(category.parent ?? null, category.bucket) : null,
    transfer: category?.transfer ?? false,
    attachIds: [] as string[],
    newChildren: [] as { name: string; icon: string }[],
  });
  const seed = useMemo(() => seedValues(existing), [existing, categories, categoryId]);

  const [name, setName] = useState(seed.name);
  const [bucket, setBucket] = useState<Bucket>(seed.bucket);
  const [icon, setIcon] = useState(seed.icon);
  // WHIT-221: the category this one rolls up into (null = top-level).
  const [parent, setParent] = useState<string | null>(seed.parent);
  // ABU-83: "Transfer, not spending" — nothing filed here counts toward budgets or Insights.
  const [transfer, setTransfer] = useState(seed.transfer);
  // WHIT-203: the useState seeds run once, but on the query layer `existing` may resolve a
  // beat AFTER mount (cold cache / deep-link). Re-seed when it arrives so an edit never
  // shows — or SAVES — a blank "create" form over a real category.
  // The re-seed checks the parent against the category's own bucket; the validity effect below
  // would see the form's OLD bucket in this same pass (and wrongly drop a non-Lifestyle parent),
  // so it skips once and re-checks when the seeded bucket lands.
  const justSeeded = useRef(false);
  useEffect(() => {
    if (!existing) return;
    setName(seed.name); setBucket(seed.bucket); setIcon(seed.icon); setTransfer(seed.transfer);
    setParent(seed.parent);
    justSeeded.current = true;
  }, [existing]);

  // Keep the held parent valid: if it ever becomes ineligible (the bucket changed, or a
  // legacy/cross-bucket link loaded), drop it to top-level. Without this a stale parent
  // could be invisible in the picker yet silently re-saved. Runs after the re-seed above.
  useEffect(() => {
    if (justSeeded.current) { justSeeded.current = false; return; }
    setParent((cur) => eligibleParent(cur, bucket));
  }, [bucket, categories, categoryId]);

  // WHIT-237: build the family from the parent's side. `attachIds` = existing categories to
  // re-parent under this one; `newChildren` = brand-new subs to create under it on save.
  const [attachIds, setAttachIds] = useState<string[]>([]);
  const [newChildren, setNewChildren] = useState<{ name: string; icon: string }[]>([]);
  const [addingChild, setAddingChild] = useState(false);
  // Categories that MAY be nested under this one (same bucket, no cycle, within the 5-level
  // cap), minus the ones already parented here (shown separately). Live-refilters on bucket.
  const currentChildren = categoryId ? categories.filter((c) => c.parent === categoryId) : [];
  const attachCandidates = eligibleChildren(categories, categoryId ?? null, parent, bucket)
    // Existing children are shown separately (as "Already nested") — drop them from the attach
    // list. A NEW category (no id) has no children yet, so nothing is dropped here.
    .filter((c) => !categoryId || c.parent !== categoryId);
  // This category's own level, so a NEW leaf sub (level self+1) can't be offered past the cap.
  // One shared helper with eligibleChildren so the depth rule can't drift (WHIT-237).
  const canAddNewChild = categoryDepth(categories, parent) < MAX_CATEGORY_DEPTH;
  const eligibleChildIds = (underParent: string | null, inBucket: Bucket) =>
    new Set(eligibleChildren(categories, categoryId ?? null, underParent, inBucket).map((c) => c.id));
  // Drop any attach pick that stops being eligible when the bucket/parent changes (mirrors the
  // parent picker's live re-filter). New children inherit the parent's bucket, so they stay.
  useEffect(() => {
    const okIds = eligibleChildIds(parent, bucket);
    // Return the SAME array when nothing is dropped — `filter` always allocates a fresh array,
    // and setting a new reference here would re-render → re-run this effect → loop forever if
    // `categories` identity is unstable (WHIT-244). Only change state when picks actually go.
    setAttachIds((prev) => {
      const next = prev.filter((id) => okIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [bucket, parent, categories, categoryId]);

  // A bucket change drops the parent and attach picks that can't share it (the effects above);
  // say so, so they don't just vanish.
  const [bucketNotice, setBucketNotice] = useState(false);
  const changeBucket = (next: Bucket) => {
    const nextParent = eligibleParent(parent, next);
    const okIds = eligibleChildIds(nextParent, next);
    setBucketNotice(nextParent !== parent || attachIds.some((id) => !okIds.has(id)));
    setBucket(next);
  };

  const color = existing?.color ?? C.accent;
  const [submitting, setSubmitting] = useState(false);
  // Block save while editing a category whose taxonomy hasn't loaded yet — otherwise a save
  // would write the default bucket/icon back over the real ones.
  const editingUnloaded = !!categoryId && !existing;
  const canSave = name.trim().length > 0 && !submitting && !editingUnloaded;
  const current = { name, bucket, icon, parent, transfer, attachIds, newChildren };
  const allowLeave = useDiscardChangesGuard(current, seed, !editingUnloaded);

  // WHIT-241: guard the whole save against a same-frame double-tap (the visible `submitting`
  // flag only blocks from the NEXT render, so two taps in one frame would both create/save).
  const runSave = useInFlightGuard();
  const save = () => runSave(async () => {
    if (!canSave) return;
    setSubmitting(true);
    // WHIT-282: capture the session stamp before the round-trip. Bail below on ANY change (sign-out
    // OR a different-account re-auth), mirroring the writers' epoch guard — a stricter superset of
    // WHIT-271's getStatus()==='anon' check, which passed once a new account had signed back in.
    // Relies on every account swap transiting 'anon' (sign-in requires a prior sign-out →
    // clearSession bumps the epoch); a future "switch account without signing out" flow would need
    // to bump the epoch on that path too.
    const epoch = s.getSessionEpoch();
    // WHIT-249: re-enable the button if a writer throws UNEXPECTEDLY (the known-failure branches
    // already reset + return; success navigates away). Re-throw so the guard still logs it.
    try {
      // 1) Save the category itself. A NEW parent must persist first so its children can point
      // at its server-assigned id (WHIT-237).
      let parentId = categoryId ?? null;
      // WHIT-240: the parent + every child write run SILENT so the per-op toasts don't stack;
      // this screen fires one summary toast at the end. On a parent failure the writer no longer
      // toasts, so own that message here before bailing.
      try {
        if (categoryId) {
          const ok = await s.saveCategory(categoryId, { name, bucket, icon, parent, transfer }, { silent: true });
          // WHIT-282: the session changed mid-save (sign-out or re-auth) → bail silently rather than
          // toasting the generic failure / navigating into the next session.
          if (s.getSessionEpoch() !== epoch) { setSubmitting(false); return; }
          if (!ok) { s.showToast('Could not save category. Please try again.'); setSubmitting(false); return; }
        } else {
          const created = await s.createCategoryInline({ name, bucket, icon, parent, transfer }, { silent: true });
          if (s.getSessionEpoch() !== epoch) { setSubmitting(false); return; }
          if (!created) { s.showToast('Could not save category. Please try again.'); setSubmitting(false); return; }
          parentId = created.id;
        }
      } catch (error) {
        // WHIT-437: a silent writer rejects rather than toasting, so say it here.
        if (s.getSessionEpoch() !== epoch) { setSubmitting(false); return; }   // WHIT-282
        const reason = writeFailureReason(error);
        s.showToast(writeFailureMessage(error, 'Could not save category. Please try again.'));
        setSubmitting(false);
        // WHIT-249: a reason means the server refused us and we HANDLED it. No reason means
        // something unexpected escaped — re-throw so useInFlightGuard still logs it.
        if (reason === null) throw error;
        return;
      }
      // 2) Attach the picked existing children + create the new inline ones under this parent.
      // Re-parenting resends the child's OWN name/bucket/icon (the PATCH replaces them); new subs
      // inherit this category's bucket. Run them together; a failure drops only that child.
      const byId = new Map(categories.map((c) => [c.id, c]));
      const ops: Promise<boolean | Category | null>[] = [];
      for (const id of attachIds) {
        const child = byId.get(id);
        if (child) ops.push(s.saveCategory(id, { name: child.name, bucket: child.bucket, icon: child.icon, parent: parentId }, { silent: true }));
      }
      for (const nc of newChildren) {
        ops.push(s.createCategoryInline({ name: nc.name, bucket, icon: nc.icon, parent: parentId }, { silent: true }));
      }
      const results = ops.length ? await Promise.allSettled(ops) : [];
      // WHIT-282: a session change during the child writes → don't fire the summary toast + router.back().
      if (s.getSessionEpoch() !== epoch) { setSubmitting(false); return; }
      const failures = results.filter((r) => r.status === 'rejected' || r.value === false || r.value === null);
      const failed = failures.length;
      // WHIT-437: fold the server's own words into the ONE summary line — but only when EVERY
      // failure gave the SAME reason. Two different refusals, or a refusal mixed with a plain
      // failure, cannot honestly be summarised as one cause, so those keep the generic tail.
      const reasons = failures.map((r) => (r.status === 'rejected' ? writeFailureReason(r.reason) : null));
      const sharedReason = failed > 0 && reasons.every((m) => m !== null && m === reasons[0]) ? reasons[0] : null;
      // WHIT-240: exactly ONE summary toast. Lead with created/updated (matching the writers' own
      // copy) so the message reads consistently, then report the sub-category outcome. Option A
      // (agreed WHIT-237): a flaky child never rolls back a good parent — it's reported, not undone.
      const verb = categoryId ? 'updated' : 'created';
      const subCount = (n: number) => `${n} sub-categor${n === 1 ? 'y' : 'ies'}`;
      if (failed > 0) {
        // WHIT-441/438: when the destination is ALREADY at its child cap, "add them from its page"
        // is circular — that page refuses them for the very same reason. Name the cap instead.
        // Any other failure (network, 5xx, a mixed cause) keeps the original advice — that page
        // may well accept a retry. The server's shared words, when there are any, still win.
        const attachParent = parentId ? categories.find((c) => c.id === parentId) : undefined;
        const parentFull = !!attachParent && childCount(categories, attachParent.id) >= MAX_CHILDREN_PER_CATEGORY;
        const tail = sharedReason
          ?? (parentFull
              ? `${attachParent!.name} already has the most sub-categories allowed (${MAX_CHILDREN_PER_CATEGORY})`
              : `add ${failed === 1 ? 'it' : 'them'} from its page`);
        s.showToast(`Category ${verb}, but ${subCount(failed)} couldn't be attached — ${endSentence(tail)}`);
      } else if (ops.length > 0) {
        s.showToast(`Category ${verb}, with ${subCount(ops.length)}.`);
      } else {
        s.showToast(`Category ${verb}.`);
      }
      allowLeave();
      router.back();
    } catch (error) {
      setSubmitting(false);
      throw error;
    }
  });
  // WHIT-241: same-frame double-tap guard on Delete (a separate latch from save — each button
  // guards only its own double-tap).
  const runRemove = useInFlightGuard();
  const onConfirmDelete = () => runRemove(async () => {
    if (!categoryId || submitting) return;
    setSubmitting(true);
    try {
      const ok = await s.deleteCategory(categoryId);
      if (!ok) return setSubmitting(false);
      allowLeave();
      router.back();
    } catch (error) {
      setSubmitting(false); // WHIT-249: re-enable on an unexpected throw; re-throw so the guard logs it
      throw error;
    }
  });
  const onDelete = () => confirmDelete(
    'Delete this category?',
    "Its budget and rules will be removed, and its transactions will become Uncategorized. This can't be undone.",
    onConfirmDelete,
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title={categoryId ? 'Edit category' : 'New category'} divider={edge.scrolled} />
      <ScrollView
        {...edge.scrollProps}
        contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // Save + Delete sit at the bottom, so the keyboard opens right over them. Inset the
        // scroll by the keyboard height so they scroll into reach (iOS); persistTaps lets a
        // tap on Save land instead of only dismissing the keyboard.
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.preview}>
          <View style={[styles.previewChip, { backgroundColor: tint(color, 0.15) }]}><Icon name={icon} size={34} color={color} /></View>
        </View>

        <CategoryFields
          variant="screen"
          name={name}
          onNameChange={setName}
          namePlaceholder="e.g. Coffee runs"
          bucket={bucket}
          onBucketChange={changeBucket}
          icon={icon}
          onIconChange={setIcon}
          parent={parent}
          onParentChange={setParent}
          parentPicker
          categories={categories}
          editId={categoryId ?? null}
          heldParentId={existing?.parent ?? null}
          noneLabel="None (top-level)"
        />
        {bucketNotice && (
          <Text style={[styles.subHint, { color: C.warn, marginTop: 8 }]} accessibilityLiveRegion="polite">
            Changing the bucket cleared the parent / sub-category picks — they must share its bucket.
          </Text>
        )}

        {/* WHIT-237: nest existing categories under this one, and/or create new subs inline. */}
        {(attachCandidates.length > 0 || canAddNewChild || currentChildren.length > 0 || newChildren.length > 0) && (
          <>
            <Text style={styles.fieldLabel}>SUB-CATEGORIES (OPTIONAL)</Text>
            {currentChildren.length > 0 && (
              <Text style={styles.subHint}>Already nested: {currentChildren.map((c) => c.name).join(', ')}</Text>
            )}
            {attachCandidates.length > 0 && (
              <View style={styles.bucketRow}>
                {attachCandidates.map((c) => {
                  const sel = attachIds.includes(c.id);
                  return (
                    <Pressable
                      key={c.id}
                      testID={`attachChild-${c.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: sel }}
                      onPress={() => setAttachIds((prev) => (sel ? prev.filter((x) => x !== c.id) : [...prev, c.id]))}
                      style={[styles.bucketBtn, { borderColor: sel ? c.color : 'rgba(255,255,255,.07)', backgroundColor: sel ? tint(c.color, 0.14) : C.card }]}
                    >
                      <Text style={[styles.bucketText, { color: sel ? c.color : C.textMid }]} numberOfLines={1}>{sel ? '✓ ' : ''}{c.name}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            {newChildren.length > 0 && (
              <View style={[styles.bucketRow, { marginTop: 8 }]}>
                {newChildren.map((nc, i) => (
                  <Pressable
                    key={`new-${i}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${nc.name}`}
                    onPress={() => setNewChildren((prev) => prev.filter((_, j) => j !== i))}
                    style={[styles.bucketBtn, { borderColor: C.accent, backgroundColor: tint(C.accentAlt, 0.14) }]}
                  >
                    <Text style={[styles.bucketText, { color: C.accentSofter }]} numberOfLines={1}>{nc.name}  ✕</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {addingChild ? (
              <View style={{ marginTop: 10 }}>
                <QuickCreateCategory
                  initialBucket={bucket}
                  lockBucket
                  submitLabel="Add sub-category"
                  onSubmit={(d) => { setNewChildren((prev) => [...prev, { name: d.name, icon: d.icon }]); setAddingChild(false); }}
                  onCancel={() => setAddingChild(false)}
                />
              </View>
            ) : (
              canAddNewChild && (
                <Pressable onPress={() => setAddingChild(true)} accessibilityRole="button" style={styles.addChildBtn}>
                  <Text style={styles.addChildText}>＋ New sub-category</Text>
                </Pressable>
              )
            )}
          </>
        )}

        <SwitchRow
          title="Transfer, not spending"
          help="Not counted in budgets or Insights. For card or loan repayments. Sub-categories need switching on separately."
          value={transfer}
          onValueChange={setTransfer}
        />

        <Pressable onPress={save} accessibilityRole="button" style={[styles.saveBtn, { backgroundColor: canSave ? C.accent : tint(C.accentAlt, 0.25) }]}>
          <Text style={[styles.saveText, { color: canSave ? C.accentInk : '#6a6a90' }]}>Save category</Text>
        </Pressable>
        {categoryId && <DeleteLink testID="category-delete" label="Delete category" onPress={onDelete} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', paddingVertical: 14 },
  previewChip: { width: 72, height: 72, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  fieldLabel: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.textMid, letterSpacing: 0.3, marginTop: 18, marginBottom: 8, marginHorizontal: 2 },
  bucketRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bucketBtn: { flexGrow: 1, minWidth: '47%', alignItems: 'center', paddingVertical: 13, borderRadius: 13, borderWidth: 1 },
  bucketText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '600' },
  subHint: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, marginBottom: 8, marginHorizontal: 2 },
  addChildBtn: { marginTop: 10, paddingVertical: 13, borderRadius: 13, borderWidth: 1, borderStyle: 'dashed', borderColor: tint(C.accentAlt, 0.4), alignItems: 'center' },
  addChildText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '600', color: C.accentSofter },
  saveBtn: { marginTop: 12, paddingVertical: 16, borderRadius: 15, alignItems: 'center' },
  saveText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700' },
});
