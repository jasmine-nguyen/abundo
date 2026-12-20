// WHIT-397 — the shared SegmentedControl (extracted from the two Insights toggles). Locks the
// contract both call sites depend on: exactly one segment reads as selected, a tap fires onChange
// with that option's value, and the badge bubble draws only when asked. The screen suites
// (insightsCycleToggle / insightsSideToggle) prove the two real toggles still behave; this proves
// the component in isolation.
import { describe, it, expect, jest } from '@jest/globals';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react-native';
import { SegmentedControl } from '../components/SegmentedControl';
import { C, tint } from '../theme';
import { styleOf } from './support/layout';

// Synthetic colours on purpose (WHIT-398): these are fixtures for the generic component, not
// production values, so they must not read as a second copy of a real theme colour.
const NUM_OPTIONS = [
  { value: 0, label: 'This cycle', testID: 'seg-current', activeTint: 'rgba(7,8,9,.16)', activeTextColor: '#9db3f9' },
  { value: 1, label: 'Last cycle', testID: 'seg-prev', activeTint: 'rgba(7,8,9,.16)', activeTextColor: '#9db3f9' },
];
const STR_OPTIONS = [
  { value: 'spending' as const, label: 'Spending', testID: 'seg-spending', activeTint: 'rgba(1,2,3,.16)', activeTextColor: '#f7768e' },
  { value: 'earning' as const, label: 'Earning', testID: 'seg-earning', activeTint: 'rgba(4,5,6,.16)', activeTextColor: '#2ac3de' },
];

describe('SegmentedControl', () => {
  it('marks exactly the selected option as selected', async () => {
    await render(<SegmentedControl value={1} onChange={jest.fn()} options={NUM_OPTIONS} />);
    expect(screen.getByTestId('seg-current').props.accessibilityState.selected).toBe(false);
    expect(screen.getByTestId('seg-prev').props.accessibilityState.selected).toBe(true);
  });

  it('fires onChange with the tapped option value (number)', async () => {
    const onChange = jest.fn();
    await render(<SegmentedControl value={0} onChange={onChange} options={NUM_OPTIONS} />);
    await fireEvent.press(screen.getByTestId('seg-prev'));
    expect(onChange).toHaveBeenCalledWith(1);
  });
});

// WHIT-846: the optional count bubble the Transactions tabs use.
describe('SegmentedControl count bubble and equal widths', () => {
  // The stray `flex` is a leftover per-option width: the control must ignore it (ABU-105).
  const BADGED = [{ ...STR_OPTIONS[0], flex: 1.45, badge: 3 }, STR_OPTIONS[1]];

  // [A2] a rose bubble, the same whether its segment is selected or not; a zero count hides.
  it.each(['spending', 'earning'] as const)('the bubble is rose with %s selected', async (value) => {
    await render(<SegmentedControl value={value} onChange={jest.fn()} options={BADGED} />);
    const count = within(screen.getByTestId('seg-spending')).getByText('3');
    expect(styleOf(count)).toMatchObject({ color: C.badBright, fontWeight: '700' });
    expect(styleOf(count.parent!).backgroundColor).toBe(tint(C.bad, 0.2));
  });

  it('draws no bubble for a zero count', async () => {
    await render(<SegmentedControl value="earning" onChange={jest.fn()} options={[{ ...STR_OPTIONS[0], badge: 0 }, STR_OPTIONS[1]]} />);
    expect(within(screen.getByTestId('seg-spending')).queryAllByText(/\d/)).toHaveLength(0);
  });

  // [A3] no badge → no bubble.
  it('draws no bubble without a badge', async () => {
    await render(<SegmentedControl value="earning" onChange={jest.fn()} options={BADGED} />);
    expect(within(screen.getByTestId('seg-earning')).queryAllByText(/\d/)).toHaveLength(0);
  });

  // ABU-105: every segment is flex 1 — a badge or a per-option width can't make one wider.
  it('gives every segment an equal width', async () => {
    await render(<SegmentedControl value="spending" onChange={jest.fn()} options={BADGED} />);
    expect(styleOf(screen.getByTestId('seg-spending')).flex).toBe(1);
    expect(styleOf(screen.getByTestId('seg-earning')).flex).toBe(1);
  });
});
