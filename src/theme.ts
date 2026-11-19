// Design tokens ported from Whittle.dc.html (Whittle).
import type { ViewStyle } from 'react-native';

// Convert a #rrggbb hex + alpha into an rgba() string (port of prototype `tint`).
// Declared above C so the tokens below can build themselves from a base hex.
// An rgba() input keeps its rgb; `a` replaces its alpha rather than multiplying it.
export function tint(hex: string, a: number): string {
  const rgb = hex.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (rgb) return `rgba(${rgb[1]},${rgb[2]},${rgb[3]},${a})`;
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// C can't reference its own keys mid-literal, so the accent-derived tokens below build from this.
// The one place the accent hex is written in the theme (WHIT-398) — the hairlines and the hero
// gradient's first stop all derive from it, so a rebrand moves them together.
// (src/context.tsx repeats this hex in its CATEGORY palette; that is a different colour that
// happens to match, not the accent, and is deliberately not wired to this.)
const ACCENT = '#7aa2f7';

// The one pressed (dim + shrink) look for every tappable thing — DESIGN.md Buttons → Pressed.
export const PRESSED: ViewStyle = { opacity: 0.8, transform: [{ scale: 0.96 }] };

export const C = {
  bg: '#16161e',
  bgDeep: '#13131a',
  card: '#1f2030',
  cardAlt: '#24263a',
  // Both hairlines ARE shades of the accent — derived, not hand-written, so repainting the accent
  // carries them with it. They were literal rgba strings until WHIT-398, which meant a new accent
  // silently left every card border on the old blue.
  hairline: tint(ACCENT, 0.1),
  hairlineStrong: tint(ACCENT, 0.16),

  text: '#c0caf5',
  textBright: '#d5daf5',
  // A muted lavender sub-label ink, used for budget "pace" lines and the income status colour.
  textInfo: '#cfd2ff',
  textMid: '#a9b1d6',
  textDim: '#8f97c0',
  textFaint: '#565f89',
  textFaintest: '#414868',
  placeholder: '#565f89',

  accent: ACCENT,
  accentSoft: '#9db3f9',
  accentSofter: '#c0caf5',
  accentInk: '#16161e',

  // The app's SECOND blue, used at ~8 alphas across ~50 surfaces: add buttons, dashed "new X"
  // rows, retry pills, wash cards, disabled Save buttons, selected rows and icon tiles, the
  // Insights cycle toggle. Written as the raw string 'rgba(124,140,255,...)' before WHIT-398.
  // Deliberately NOT a shade of accent: this is #7c8cff = rgb(124,140,255), accent is
  // #7aa2f7 = rgb(122,162,247). Rewriting tint(C.accentAlt, a) as tint(C.accent, a) silently
  // repaints it a greener blue — accentAltSweep.logic.test.ts is what catches that.
  // The wash surfaces (AiCoachCard, mortgage contribCard, milestone nextCard, budget/edit recBtn,
  // transactions hint) all sit at 0.1 fill / 0.22 border — different shapes, one material.
  // accentAltWashCards.logic.test.ts is what keeps them matching.
  accentAlt: '#7c8cff',

  good: '#2ac3de',
  goodBright: '#42d4ec',
  surplus: '#7ee0a0', // brighter green for the Earned-vs-Spent surplus headline (WHIT-324)
  warn: '#e0af68',
  bad: '#f7768e',
  badBright: '#ff8fa3',

  purple: '#bb9af7',
  purpleWash: 'rgba(201,179,245,.16)',
  // Pale lavender figure text on the purple equity card (mortgage + milestone screens).
  purpleSoft: '#d9c9f7',
  // ABU-77: only for the account icon tiles (ACCOUNT_ACCENTS).
  accountMagenta: '#d673bc',
  accountYellow: '#e3e446',

  // Ink drawn ON a bright surface — accentInk on the accent-blue buttons, heroInk on the hero
  // gradient. Both are the screen background's hex, but that is a coincidence of the palette, not
  // a derivation: they are chosen for contrast against what they sit on, while bg is chosen for
  // the surface itself. Pinned by themeInkTokens.logic.test.ts [Q22]/[Q23] so a retune of one
  // can't silently move the other — unlike the "Other" wedge, legibility really is at stake here.
  heroInk: '#16161e',
  heroInk2: '#1a1b26',
  // Hero-tile decoration on the accent surface: heroInkSoft is the muted eyebrow label ink,
  // heroBlobFill the pale corner-blob wash, heroInkWash the dark tint behind chips, pills and bar
  // tracks on the hero gradient (WHIT-749).
  heroInkSoft: 'rgba(20,18,50,.62)',
  heroInkWash: 'rgba(21,18,58,.16)',
  heroBlobFill: 'rgba(255,255,255,.1)',
  // The muted icon-tile fill behind an inactive glyph (empty repayment chip, an unreached milestone).
  neutralWash: 'rgba(255,255,255,.06)',
  // The unfilled rail behind every progress bar (budget, goal, mortgage, apply-rules).
  progressTrack: 'rgba(255,255,255,.07)',
  // The "today" target tick on budget bars.
  progressTick: 'rgba(255,255,255,.85)',

  // Pop-up sheet frame (WHIT-846): the sheet + selection action bar surface, toast, dark backdrop,
  // light borders, field border, drag handle, and greyed-out button text.
  sheet: '#161620',
  toast: '#26262f',
  scrim: 'rgba(0,0,0,.55)',
  borderLight: 'rgba(255,255,255,.1)',
  fieldBorder: 'rgba(255,255,255,.08)',
  grabber: 'rgba(255,255,255,.18)',
  textDisabled: '#6a6a90',

  // Card 609 — Ask Abundo chat (the design handoff's Tokyo Night values).
  chatSheet: '#1a1b26',
  chatControl: '#24283b', // close button, highlighted prompt, stop/idle send, dividers
  chatPrompt: '#1f2335', // suggested-prompt surface
  chatFieldBorder: '#292e42',
  chatChipBorder: '#3b4261', // action chips + the sheet grabber
  chatMuted: '#787c99', // source line, tool status, chart axis, footnote
  chatCardBorder: tint(ACCENT, 0.12),
  // Under-budget delta green. Not C.good, which is the app's cyan.
  chatUnder: '#9ece6a',
  askRing: tint('#c0caf5', 0.08),
  askShadow: '#000000',
  // The goal-milestone banner's soft drop shadow (WHIT-747).
  celebrationShadow: '#000000',

  // Hero card gradient (Tokyo Night): accent-blue → indigo → purple, 150°.
  // The gradient starts on the accent by design, so it derives rather than copying the hex.
  heroGradFrom: ACCENT,
  heroGradMid: '#8b8ff5',
  heroGradTo: '#bb9af7',
} as const;

// WHIT-215 / ABU-65: account cards carry no server-side colour, so each account gets a stable
// cosmetic accent picked from its id (accountAccent) — purely visual. No green, cyan or rose, so a
// chip never reads like the balance's money colours. ABU-77: every pair also stays distinct under
// red-green colour blindness (guarded in accountDisplay.logic.test.ts).
export const ACCOUNT_ACCENTS = [C.accent, C.accountMagenta, C.warn, C.accountYellow] as const;

export const FONT = {
  // 'Inter Tight' / 'Inter' in the mockup. On web these resolve via the Google Fonts
  // stylesheet (so fontWeight works); on native they are registered by expo-font in
  // app/_layout with a representative weight per family.
  display: 'Inter Tight',
  body: 'Inter',
} as const;

export function fmt(n: number): string {
  return '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
}

// The refund / remainder-"Other" / reversed-source / normal row convention shared by the Insights
// category list and the Earned/Spent breakdown screen (WHIT-375/376). A refund reads as an UNSIGNED
// green credit (fmt drops the sign; the green carries "credit"); a remainder "Other" plug is dimmed
// and KEEPS its sign when negative (it can be, and the rows must still add up — WHIT-357); a REVERSED
// income source (WHIT-376) is a real, tappable category clawed back this cycle — it shows a signed
// "−$X" in a neutral mid tone (a reduction, not a green gain) with a BRIGHT name (it's a real row);
// a normal row is a positive amount in the bright ink. `spent` is the row's signed amount
// (CategoryBreakdownRow.spent / the breakdown screen's item amount). One source of truth so the
// screens can't drift (the refund line already regressed to a signed "-$30" once).
export function breakdownLineStyle(
  row: { isRefund?: boolean; isRemainder?: boolean; isReversed?: boolean; spent: number },
): { amountText: string; amountColor: string; nameColor: string } {
  const { isRefund, isRemainder, isReversed, spent } = row;
  return {
    amountText: (isRemainder || isReversed) && spent < 0 ? `-${fmt(spent)}` : fmt(spent),
    amountColor: isRefund ? C.good : isRemainder ? C.textDim : isReversed ? C.textMid : C.textBright,
    nameColor: isRefund || isRemainder ? C.textDim : C.textBright,
  };
}

// Half-a-cent float-dust tolerance (WHIT-380). A signed money amount whose |value| is below this
// reconciles to zero: drop it (a ~$0-net income source) or suppress the "adjustment" plug (its
// residual is dust). Real money only goes to the cent, so anything under half a cent is rounding
// noise, never a real amount. The single source of truth for the three reconcile guards that
// previously each hard-coded 0.005 (src/context.tsx, src/queries.ts).
export const RECONCILE_EPSILON = 0.005;

// The muted "Pending/refund adjustment" reconciliation row's shared visual fields (WHIT-380). Both
// the Spend remainder line and the Earned adjustment plug (src/context.tsx — categoryBreakdown and
// incomeBreakdown) build a row from these — spread this in and add each screen's own shape
// fields. One source of truth so the label/icon/tone can't drift between the two (they duplicated
// these literals by hand before, and the sibling refund line had already regressed once).
export const ADJUSTMENT_ROW = {
  name: 'Pending/refund adjustment',
  icon: 'sliders',
  color: C.textDim,
  chipBg: tint(C.textDim, 0.15),
} as const;

export function fmt2(n: number): string {
  return (n < 0 ? MINUS : '+') + '$' +
    Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// An account balance label (WHIT-212): "-$596,642.43" / "$96,270.59". The sign shows only
// for a negative balance (money owed) — a positive balance is bare, with colour (green vs
// red) carrying "in credit vs owing". Distinct from fmt2, which always prefixes + or a real minus (MINUS); this keeps the hyphen.
export function fmtBalance(n: number): string {
  return (n < 0 ? '-' : '') + '$' +
    Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// A money label that stays whole-dollar unless the amount has real cents, so a "spent"/"left"
// figure matches the transaction rows it's summed from: $80 reads "$80", but $73.50 reads
// "$73.50" instead of rounding up to "$74". Unsigned (abs) like fmt — the budget hero shows no
// sign. Distinct from fmt (always whole) and fmt2 (always 2dp, always signed).
export function fmtExact(n: number): string {
  const abs = Math.abs(n);
  const hasCents = Math.round(abs * 100) % 100 !== 0;
  return '$' + abs.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

// A real minus (−) glued to the "$" after it by a word joiner (U+2060), so large text never wraps between them (WHIT-741).
export const MINUS = '−\u2060';

// fmtExact with a real minus (−) when it rounds below zero at the cent.
export function fmtSignedExact(n: number): string {
  if (Math.round(n * 100) < 0) return MINUS + fmtExact(n);
  return fmtExact(n);
}

// One decimal place of `unit`, but ONLY when that says the figure exactly; otherwise the full
// amount. Rounding is deliberately not allowed: this labels a LIMIT, and rounding up would name
// an amount the limit itself rejects — "$1.3B or less" when the real cap is $1.25B sends the user
// round a loop, retyping the figure the message gave them. Naming it in full is never wrong.
function scaledOrFull(abs: number, unit: number, suffix: string): string {
  if ((abs * 10) % unit !== 0) return fmt(abs);
  return `$${abs / unit}${suffix}`;
}

// A short money label for warning copy — "$1B", "$1.5B", "$500M". Drops a trailing ".0", so a
// round billion reads "$1B" rather than "$1.0B", and spells out anything one decimal can't say
// exactly ($1,250,000,000). Below a million it defers to fmt — abbreviating small amounts reads
// worse than spelling them out. Unsigned (abs) like fmt. Used for the loan form's ceiling toasts
// (WHIT-393) so the message follows LOANFACTS_FIELD_MAX instead of hard-coding the figure.
export function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return scaledOrFull(abs, 1_000_000_000, 'B');
  if (abs >= 1_000_000) return scaledOrFull(abs, 1_000_000, 'M');
  return fmt(abs);
}

// A checkpoint's short money label (ABU-129): "$200", "$1.5k", "$150k", "$2.5M". Thousands only
// abbreviate when one decimal says them exactly ($1,250 stays full). Twin of
// shared/goal_checkpoints.py format_checkpoint_amount (the push text).
export function fmtShort(n: number): string {
  const abs = Math.abs(n);
  if (abs < 1000) return fmt(abs);
  if (abs < 1_000_000) return scaledOrFull(abs, 1000, 'k');
  return fmtCompact(abs);
}

// A short "when did this happen" label from an ISO timestamp (e.g. "just now",
// "5m ago", "3h ago", "2d ago"). `now` is injectable so it can be unit-tested
// deterministically. Returns '' for a null/blank/unparseable input so callers can
// simply hide the stamp. Future timestamps (clock skew) clamp to "just now".
export function agoLabel(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const mins = Math.floor((now - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
