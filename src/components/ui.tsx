import React from 'react';
import { ActivityIndicator, View, Text, Pressable, StyleSheet, Switch, ViewStyle, TextStyle, StyleProp } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { C, FONT, tint } from '../theme';
import { Glyph } from '../icons';
import { LARGE_TEXT_MAX_SCALE, TITLE_MAX_SCALE } from '../hooks/useLargeText';

// WHIT-615 — a full-bleed gradient layer. iOS react-native-svg saves a shape's `%` sizes from
// its first draw and never updates them on resize, so the Rect is sized in a 0-1 viewBox that
// is stretched to the current size on every draw. Corners come from the wrapper View, never `rx`.
// The Svg needs its absoluteFill style and no width/height: without them the library quietly
// falls back to width="100%".
export function GradientFill({ id, stops, x2, y2, borderRadius }: {
  id: string; stops: [offset: number, color: string][]; x2: number; y2: number; borderRadius?: number;
}) {
  return (
    <View style={[StyleSheet.absoluteFill, { borderRadius, overflow: 'hidden' }]} pointerEvents="none">
      <Svg style={StyleSheet.absoluteFill} viewBox="0 0 1 1" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2={x2} y2={y2}>
            {stops.map(([offset, color]) => <Stop key={offset} offset={offset} stopColor={color} />)}
          </LinearGradient>
        </Defs>
        <Rect width={1} height={1} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

// Full-bleed 150° accent→purple gradient fill for hero cards (Tokyo Night). Renders as an
// absolutely-positioned layer, so drop it as the FIRST child of a position:relative,
// overflow:hidden hero card — it sits behind the decorative blobs and the content, which
// use C.heroInk / C.heroInk2 so they stay legible on the light-blue fill. Reads the
// heroGradFrom → heroGradMid → heroGradTo theme tokens.
export function HeroGradientFill() {
  return (
    <GradientFill
      id="heroGrad" x2={0.5} y2={1}
      stops={[[0, C.heroGradFrom], [0.55, C.heroGradMid], [1, C.heroGradTo]]}
    />
  );
}

// The hero card's two soft corner circles (DESIGN.md). Drop in right after HeroGradientFill.
export function HeroBlobs() {
  return (
    <>
      <View style={styles.heroBlob1} />
      <View style={styles.heroBlob2} />
    </>
  );
}

// A Retry affordance for a failed-read error state. Owns the accessibility contract (button
// role + a screen-reader label) and the "Retry" label in ONE place, so the app's several
// error states — the Goal hero balance error, the Goal repayment error, and the milestone
// balance error — can't drift apart on a11y (WHIT-121). WHIT-771: it also owns the default
// accent chip look; a caller's style/textStyle is merged on top (e.g. hero-ink on the light hero).
// ABU-47: a retry can take seconds (the query layer backs off between attempts), so while the
// onPress promise is pending the button shows a spinner and ignores taps.
export function RetryButton({ onPress, label, testID, style, textStyle }: {
  onPress: () => unknown; label: string; testID: string;
  style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle>;
}) {
  const [busy, setBusy] = React.useState(false);
  const press = async () => {
    setBusy(true);
    try { await onPress(); } finally { setBusy(false); }
  };
  return (
    <Pressable onPress={press} disabled={busy} style={[styles.retryBtn, style]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy }} testID={testID}>
      {busy ? <ActivityIndicator color={C.accentSoft} testID={`${testID}-busy`} /> : <Text style={[styles.retryText, textStyle]}>Retry</Text>}
    </Pressable>
  );
}

// WHIT-823: the milestones card until its plan is in — a title-only card while loading, or a short
// message + Retry if the first load failed — so neither falls through to the empty "set it up" invite.
export function MilestonesCardStatus({ error, onRetry, testIDPrefix }: {
  error: boolean; onRetry: () => void; testIDPrefix: string;
}) {
  return (
    <View style={styles.card} testID={error ? undefined : `${testIDPrefix}-loading`}>
      <Text style={styles.cardTitle}>Your payoff milestones</Text>
      {error && (
        <View style={styles.cardErrorRow}>
          <Text style={styles.cardErrorText} accessibilityLiveRegion="polite">Couldn't load your milestones.</Text>
          <RetryButton onPress={onRetry} label="Retry loading your milestones" testID={`${testIDPrefix}-retry`} />
        </View>
      )}
    </View>
  );
}

// WHIT-702: a text button in the ScrollChromeHeader's top bar (Select / Cancel / Export).
export function HeaderTextButton({ label, onPress, testID, busy = false, accessibilityLabel }: {
  label: string; onPress: () => void; testID?: string; busy?: boolean; accessibilityLabel?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      hitSlop={8}
      style={styles.hdrBtn}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy }}
    >
      {busy ? <ActivityIndicator color={C.accentSoft} /> : <Text style={styles.hdrBtnText} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{label}</Text>}
    </Pressable>
  );
}

// ABU-101: the quiet red "Delete …" text link at the bottom of the edit and detail pages.
export function DeleteLink({ label, onPress, testID, busy = false, busyLabel }: {
  label: string; onPress: () => void; testID?: string; busy?: boolean; busyLabel?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={busy}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy }}
      style={[styles.deleteLink, busy && { opacity: 0.6 }]}
    >
      <Text style={styles.deleteText}>{busy && busyLabel ? busyLabel : label}</Text>
    </Pressable>
  );
}

// A pace progress bar: posted (solid) + pending (translucent) + target tick.
export function BudgetBar({
  postedPct, pendingPct, targetPct, postedColor, pendingTint, height = 10, showTarget = true, tickTail = 18,
}: {
  postedPct: number; pendingPct: number; targetPct: number;
  postedColor: string; pendingTint: string; height?: number; showTarget?: boolean;
  // How far the tick's band reaches below the bar; small when nothing sits under it (WHIT-741).
  tickTail?: number;
}) {
  return (
    <View testID="budget-bar">
      <View style={[styles.track, { height, borderRadius: height * 0.6 }]}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${postedPct}%`, backgroundColor: postedColor, borderTopLeftRadius: height * 0.6, borderBottomLeftRadius: height * 0.6 }} />
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: `${postedPct}%`, width: `${pendingPct}%`, backgroundColor: pendingTint }} />
      </View>
      {showTarget && (
        <View style={{ position: 'relative', height: tickTail, marginTop: 1 }}>
          <View style={{ position: 'absolute', top: -13, bottom: 0, width: 2, backgroundColor: C.progressTick, left: `${targetPct}%` }} />
        </View>
      )}
    </View>
  );
}

// Plain progress bar with a gradient-ish single fill colour.
export function Bar({ pct, color, track = C.progressTrack, height = 10, markers }: { pct: number; color: string; track?: string; height?: number; markers?: { pct: number; reached: boolean }[] }) {
  const a11y = {
    accessible: true,
    accessibilityRole: 'progressbar' as const,
    accessibilityValue: { min: 0, max: 100, now: Math.round(Math.min(100, Math.max(0, pct))) },
  };
  const fill = (outer?: typeof a11y) => (
    <View {...outer} style={{ height, borderRadius: height * 0.6, backgroundColor: track, overflow: 'hidden' }}>
      <View style={{ height: '100%', width: `${pct}%`, backgroundColor: color, borderRadius: height * 0.6 }} />
    </View>
  );
  // No markers → the exact same single view as before, so every other Bar caller is unaffected.
  if (!markers?.length) return fill(a11y);

  // WHIT-486: checkpoint dots overlaid on the bar — filled = reached, hollow (card-coloured centre)
  // = not yet. The overlay is a sibling that doesn't clip, so a dot at 0%/100% can overhang the
  // rounded ends instead of being cut off by the track's overflow:hidden. `markers[].pct` is 0..1.
  const dot = height + 2;
  return (
    <View {...a11y} style={{ position: 'relative' }}>
      {fill()}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: (height - dot) / 2, height: dot }}>
        {markers.map((m, i) => (
          <View
            key={i}
            testID={m.reached ? 'bar-dot-reached' : 'bar-dot'}
            style={{
              position: 'absolute', left: `${m.pct * 100}%`, marginLeft: -dot / 2,
              width: dot, height: dot, borderRadius: dot / 2,
              borderWidth: 2, borderColor: color,
              backgroundColor: m.reached ? color : C.card,
            }}
          />
        ))}
      </View>
    </View>
  );
}

export function SectionLabel({ children, style, testID }: { children: React.ReactNode; style?: TextStyle; testID?: string }) {
  return (
    <Text testID={testID} style={[styles.sectionLabel, style]} accessibilityRole="header" maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>
      {children}
    </Text>
  );
}

// WHIT-711: the tinted square icon button in a header (the "+" buttons, the Settings gear).
export function HeaderIconButton({ icon, onPress, accessibilityLabel, testID, iconSize = 22 }: {
  icon: string; onPress: () => void; accessibilityLabel: string; testID?: string; iconSize?: number;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      hitSlop={8}
      style={styles.hdrIconBtn}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Glyph name={icon} size={iconSize} color={C.accentSoft} />
    </Pressable>
  );
}

// A settings card with a title, help text and an on/off switch (budget smoothing, a transfer category).
export function SwitchRow({ title, help, value, onValueChange, disabled = false }: {
  title: string; help: string; value: boolean; onValueChange: (value: boolean) => void; disabled?: boolean;
}) {
  return (
    <View style={[styles.switchRow, disabled && { opacity: 0.6 }]}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={styles.switchTitle}>{title}</Text>
        <Text style={styles.switchHelp}>{help}</Text>
      </View>
      <Switch
        accessibilityLabel={title}
        accessibilityHint={help}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ true: C.accent, false: tint(C.accentAlt, 0.25) }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  deleteLink: { marginTop: 28, alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 16 },
  deleteText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '600', color: C.bad },
  switchRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 16, padding: 16, marginTop: 18 },
  switchTitle: { fontFamily: FONT.body, fontSize: 15, fontWeight: '700', color: C.textBright },
  switchHelp: { fontFamily: FONT.body, fontSize: 12.5, lineHeight: 17, color: C.textDim, marginTop: 4 },
  heroBlob1: { position: 'absolute', right: -30, top: -30, width: 150, height: 150, borderRadius: 75, backgroundColor: C.heroBlobFill },
  heroBlob2: { position: 'absolute', right: 34, bottom: -46, width: 90, height: 90, borderRadius: 45, backgroundColor: C.heroBlobFill },
  hdrIconBtn: { width: 40, height: 40, backgroundColor: tint(C.accentAlt, 0.16), borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  track: { position: 'relative', backgroundColor: C.progressTrack, overflow: 'hidden' },
  sectionLabel: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.textMid, letterSpacing: 0.3, marginHorizontal: 4, marginBottom: 8 },
  hdrBtn: { height: 40, paddingHorizontal: 8, alignItems: 'flex-end', justifyContent: 'center' },
  hdrBtnText: { fontFamily: FONT.body, fontSize: 14.5, fontWeight: '700', color: C.accentSoft },
  retryBtn: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 12, backgroundColor: tint(C.accentAlt, 0.16) },
  retryText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.accentSoft },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 18, padding: 16, marginBottom: 12 },
  cardTitle: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.textBright },
  cardErrorRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 },
  cardErrorText: { flex: 1, fontFamily: FONT.body, fontSize: 13, color: C.textDim },
});

// The Goal screens' secondary card look (Home loan, Milestone), kept in one place.
export const cardStyle = styles.card;

// The big-figure balance card the Accounts net-worth card and the account page share (ABU-140).
export const balanceCardStyles = StyleSheet.create({
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 18, padding: 18 },
  label: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '600', color: C.textMid, letterSpacing: 0.2 },
  amount: { fontFamily: FONT.display, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, marginTop: 4 },
});
