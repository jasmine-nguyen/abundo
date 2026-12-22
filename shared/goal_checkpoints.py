"""Goal-checkpoint crossing celebration (WHIT-479 slice 4a).

When a goal's balance passes one of its checkpoints — UPWARD for a savings (grow) goal, DOWNWARD
for a debt (paydown) goal — send ONE Expo push, once ever per checkpoint. Reuses the
mortgage-milestone marker SHAPE (repository_notify's NOTIFY#GOALCHECKPOINT set) without touching
the mortgage feature (shared/milestones.py, NOTIFY#MILESTONE) — the crossing predicate is net-new
because crossed_milestones is downward-only and structurally can't detect an upward crossing.
"""

import logging
from decimal import Decimal

from goal_nudge import format_whole_dollars
from push import send_push

logger = logging.getLogger(__name__)

_TITLE = "\U0001f389 Checkpoint reached — {amount}!"
_BODY = "You hit {amount} on your {name}. Keep going! \U0001f4aa"


def _scaled_or_full(amount: Decimal, unit: int, suffix: str) -> str:
    if (amount * 10) % unit != 0:
        return f"${format_whole_dollars(amount)}"
    scaled = amount / unit
    if scaled == scaled.to_integral_value():
        return f"${int(scaled)}{suffix}"
    return f"${scaled.quantize(Decimal('0.1'))}{suffix}"


def format_checkpoint_amount(amount) -> str:
    """A checkpoint's short money label (ABU-129): "$200", "$1.5k", "$150k", "$2.5M". The exact
    twin of fmtShort in src/theme.ts, so the push names the rung the way the app does. Whole
    dollars round half-up like the app's Math.round; a scaled figure only when one decimal says
    it exactly."""
    amount = abs(Decimal(str(amount)))
    if amount < 1000:
        return f"${format_whole_dollars(amount)}"
    if amount < 1_000_000:
        return _scaled_or_full(amount, 1000, "k")
    if amount < 1_000_000_000:
        return _scaled_or_full(amount, 1_000_000, "M")
    return _scaled_or_full(amount, 1_000_000_000, "B")


def normalise_goal_balance(value: Decimal, direction: str, synced: bool) -> Decimal:
    """Collapse a signed balance into the same non-negative quantity the checkpoint amounts and
    the goal card's "N of M reached" count (src/context.tsx normaliseBalance) live in — its exact
    Python twin. grow -> the savings amount (an overdrawn account clamps to 0); paydown -> the
    amount OWED as a positive (a synced loan is stored negative, a manual debt entered positive)."""
    if direction == "grow":
        return max(Decimal(0), value)
    return max(Decimal(0), -value if synced else value)


def _checkpoint_marker(goal_id: str, checkpoint: dict) -> str:
    """The once-ever dedup marker for a crossed checkpoint: the goal id + the checkpoint's
    permanent id + its cent-quantized amount (mirrors shared/milestones.py _plan_marker). Keying
    on the id survives rename/reorder; including the amount means re-pointing a checkpoint re-arms
    its celebration; the cent quantize keeps the marker byte-stable across polls regardless of how
    the stored Decimal formats (5000 / 5000.0 / 5000.00 all -> the same "...:bal:5000.00")."""
    amount = Decimal(str(checkpoint["amount"])).quantize(Decimal("0.01"))
    return f"g:{goal_id}:cp:{checkpoint['id']}:bal:{amount}"


def crossed_checkpoints(goal: dict, old_norm, new_norm) -> list:
    """The checkpoints the balance crossed on this tick, in stored-ladder order (furthest-along
    last). Direction-aware and net-new: grow crosses UPWARD (old < amount <= new), paydown
    DOWNWARD (old > amount >= new). The inclusive `new` edge matches the goal card's reached rule
    (balance >= amount / <= amount) so the card and the celebration never disagree.

    Empty when old_norm is None (the first-ever balance — the seed guard, so a brand-new goal
    doesn't fire a burst) or nothing was crossed. A checkpoint at/below the start never fires: old
    was already past it, so there's no crossing (baseline tolerance falls out here for free)."""
    if old_norm is None:
        return []
    grow = goal.get("direction") == "grow"
    crossed = []
    for checkpoint in goal.get("checkpoints") or []:
        amount = Decimal(str(checkpoint["amount"]))
        reached = old_norm < amount <= new_norm if grow else old_norm > amount >= new_norm
        if reached:
            crossed.append(checkpoint)
    return crossed


def notify_goal_checkpoint_crossing(
    old_signed, new_signed, *, goal, goal_id, synced, device_repo, notify_repo, scope=None
) -> int:
    """Send one push when a goal's balance crosses a checkpoint. Fires the furthest-along freshly
    crossed checkpoint and claims EVERY freshly-crossed one in one all-or-nothing write before sending,
    so a concurrent caller on the same crossing can't send too (ABU-89). The claim stands
    regardless of send outcome, because
    the stored prior balance means a crossing is never re-detected, so "mark only on send" would
    lose the push forever on a transient failure. Short-circuits before any I/O when nothing was
    crossed, and before sending when no device is registered. Returns 1 if a push was sent, else 0.
    Best-effort: the caller swallows.

    `scope` is the multi-tenant seam (mirrors milestones): None is the single shared tenant today.
    """
    direction = goal.get("direction")
    old_norm = None if old_signed is None else normalise_goal_balance(Decimal(str(old_signed)), direction, synced)
    new_norm = normalise_goal_balance(Decimal(str(new_signed)), direction, synced)

    crossed = crossed_checkpoints(goal, old_norm, new_norm)
    if not crossed:
        return 0

    fired = notify_repo.fired_goal_checkpoints(scope)
    fresh = [cp for cp in crossed if _checkpoint_marker(goal_id, cp) not in fired]
    if not fresh:
        return 0

    tokens = device_repo.list_tokens()
    if not tokens:
        # No device registered yet: send nothing AND mark nothing, so the marker isn't burned on a
        # push no one could receive. NB this only re-fires if the balance genuinely crosses the rung
        # AGAIN later — for a synced goal the poller stores `new`, so next poll old==new (already
        # past) and this exact crossing is not re-detected. A crossing while push is disabled is
        # therefore forgone, not deferred; that's acceptable (the user wasn't going to receive it).
        return 0

    # Claim before sending (ABU-89): the daily poll and a refresh can see the same crossing at
    # once, and only the caller whose claim lands sends.
    if not notify_repo.claim_goal_checkpoints_fired({_checkpoint_marker(goal_id, cp) for cp in fresh}, scope):
        return 0

    # fresh[-1] is the furthest-along freshly-crossed rung — last in stored-ladder order. Safe ONLY
    # because the writer (_validate_goal_checkpoints in lambda_api) enforces a strictly increasing
    # ladder for grow / strictly decreasing for paydown, so stored order == monotonic in direction
    # (grow -> highest last, paydown -> lowest-owed last). If a future write path stored an unordered
    # ladder this would name the wrong rung; the ordering invariant lives at write time, not here.
    furthest = fresh[-1]
    amount = format_checkpoint_amount(furthest["amount"])  # never the stored label (ABU-129)
    send_push(
        _TITLE.format(amount=amount),
        _BODY.format(amount=amount, name=goal.get("name") or "goal"),
        tokens,
        data={"type": "goalcheckpoint", "goalId": goal_id},  # deep-link a tap to the goals screen
    )
    return 1


def check_goal_checkpoints(deltas, *, goals_repo, device_repo, notify_repo) -> None:
    """Celebrate any goal-checkpoint crossing on a batch of {account_id, old, new} balance deltas
    (the daily poll's or a pull-to-refresh's). One push per synced goal whose linked account crossed
    a checkpoint; once ever per checkpoint. Manual goals cross when their balance is SAVED, so
    they're handled at the PUT, not here."""
    if not deltas:
        return
    goals = goals_repo.list_goals()
    if not goals:
        return
    delta_by_account = {d["account_id"]: d for d in deltas}
    for goal_id, goal in goals.items():
        account_id = goal.get("account_id")
        if not account_id:
            continue  # manual goal — celebrated at save time
        delta = delta_by_account.get(account_id)
        if delta is None:
            continue  # this account wasn't fetched this run
        # Per-goal isolation: one goal's transient DB hiccup must not abort the loop, or a later
        # goal that also crossed this run would never fire AND never be marked — and next run its
        # `old` is already past the rung, so that celebration is lost forever, not merely deferred.
        try:
            notify_goal_checkpoint_crossing(
                delta["old"], delta["new"],
                goal=goal, goal_id=goal_id, synced=True,
                device_repo=device_repo, notify_repo=notify_repo,
            )
        except Exception as e:
            logger.error("goal checkpoint push failed for %s, continuing: %s", goal_id, e)
