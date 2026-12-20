import { parseAmount } from './numutil';
import { checkpointsError, type Direction } from './checkpoints';
import type { GoalCheckpointInput } from './api';

// The goal form's fields that can carry an error, in the order they appear on the form.
export const GOAL_FIELDS = ['name', 'account', 'manualBalance', 'manualAsOf', 'targetAmount', 'targetDate', 'checkpoints', 'baseline'] as const;
export type GoalField = typeof GOAL_FIELDS[number];

export interface GoalFormInput {
  name: string;
  direction: Direction;
  source: 'synced' | 'manual';
  accountId: string | null;
  manualBalance: string;
  manualAsOf: string;
  targetAmount: string;
  targetDate: string | null;
  baseline: string;
  checkpoints: GoalCheckpointInput[];
  // The saved goal's dates: an unchanged past date on an overdue goal stays editable (WHIT-257).
  savedTargetDate?: string;
  savedAsOf?: string | null;
  todayISO: string;
}

// Every problem with the goal form at once, keyed by field. Empty when the form can be saved.
export function goalFormErrors(f: GoalFormInput): Partial<Record<GoalField, string>> {
  const errors: Partial<Record<GoalField, string>> = {};
  if (f.name.trim() === '') errors.name = 'Give your goal a name.';

  if (f.source === 'synced' && f.accountId == null) errors.account = 'Pick an account to track.';
  if (f.source === 'manual') {
    if (!(parseAmount(f.manualBalance) >= 0)) errors.manualBalance = 'Enter a starting balance.';
    // Mirror the target guard: only a freshly-changed as-of is bounded to today-or-earlier.
    if (f.manualAsOf !== f.savedAsOf && !(f.manualAsOf <= f.todayISO)) errors.manualAsOf = "The as-of date can't be in the future.";
  }

  const amount = parseAmount(f.targetAmount);
  const grow = f.direction === 'grow';
  if (grow && !(amount > 0)) errors.targetAmount = 'Enter a target amount above $0.';
  if (!grow && !(amount >= 0)) errors.targetAmount = 'Enter a target amount.';

  if (f.targetDate == null) errors.targetDate = 'Pick a target date.';
  // Defence-in-depth for the picker's minimumDate, scoped to a CHANGED date (WHIT-257).
  else if (f.targetDate !== f.savedTargetDate && !(f.targetDate > f.todayISO)) errors.targetDate = 'Pick a target date in the future.';

  // Baseline (optional): for a grow goal it sits BELOW the target; for a pay-down goal it's the
  // starting balance owed, ABOVE it. Off the wrong side leaves a permanently 0% bar.
  const baseline = parseAmount(f.baseline);
  if (f.baseline.trim() !== '' && !(baseline >= 0)) errors.baseline = 'Enter a valid starting amount.';

  // The checks below measure against the target, so they wait until it's valid.
  if (errors.targetAmount) return errors;
  if (baseline >= 0 && grow && !(baseline < amount)) errors.baseline = 'The starting amount should be below your target.';
  if (baseline >= 0 && !grow && !(baseline > amount)) errors.baseline = 'The starting amount should be above your target.';
  const checkpointError = checkpointsError(f.checkpoints, f.direction, amount);
  if (checkpointError) errors.checkpoints = checkpointError;
  return errors;
}
