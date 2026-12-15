// What to do with an open call this monitor tick: nothing, ask Claude (take profit or cut a loss), or close now.

import {
  CONFIRM_CHECKS,
  HOLD_REVIEW_EVERY_SECS,
  LOCK_FLOOR,
  LOSS_REVIEW,
  LOSS_REVIEW_EVERY_SECS,
  PROFIT_LOCK,
  PROFIT_LOCK_FROM,
  PULLBACK_REVIEW,
  ROTATE_AFTER_SECS,
  ROTATE_BELOW,
  STOP_LOSS,
  TAKE_PROFIT,
  TAKE_PROFIT_CLOSE,
  TRAIL_FROM,
  TRAIL_KEEP,
  TRAIL_SWINGS,
} from "./config";

export type ExitStep = { step: "none" } | { step: "review"; kind: "profit" | "loss" } | { step: "close"; why: string };

/** The gain at which a call held past the take-profit closes: the floor, until the peak reaches TRAIL_FROM;
 *  then whichever of "keep TRAIL_KEEP of the peak" and "peak minus TRAIL_SWINGS typical 1m swings" leaves more room. */
export function exitLine(peak: number, swing: number): number {
  if (peak < TRAIL_FROM) return LOCK_FLOOR;
  return Math.max(LOCK_FLOOR, Math.min(peak * TRAIL_KEEP, peak - TRAIL_SWINGS * swing));
}

/** The gain at or under which the call closes without asking, and what to call it; null = no line. */
/** Whether a call this old (seconds since its swap) closes at -ROTATE_BELOW to free its slot. */
export function rotating(age: number | undefined): boolean {
  return ROTATE_AFTER_SECS !== null && age !== undefined && age >= ROTATE_AFTER_SECS;
}

export function closeLine(peak: number, swing: number, held: boolean, age?: number): { line: number; why: string } | null {
  if (held) {
    const line = exitLine(peak, swing);
    return {
      line,
      why: line === LOCK_FLOOR ? `stayed at the ${pc(LOCK_FLOOR)} floor` : `stayed under ${pc(line)}, trailing its ${pc(peak)} peak`,
    };
  }
  if (PROFIT_LOCK_FROM !== null && peak >= PROFIT_LOCK_FROM) {
    return { line: PROFIT_LOCK, why: `gave back to ${pc(PROFIT_LOCK)} after a ${pc(peak)} peak` };
  }
  if (rotating(age) && (STOP_LOSS === null || ROTATE_BELOW < STOP_LOSS)) {
    return { line: -ROTATE_BELOW, why: `still at -${pc(ROTATE_BELOW)} or worse after ${Math.round(ROTATE_AFTER_SECS! / 3600)}h: freeing the slot for a fresh call` };
  }
  if (STOP_LOSS !== null) return { line: -STOP_LOSS, why: `hit the -${pc(STOP_LOSS)} stop-loss` };
  return null;
}

const pc = (x: number) => `${(x * 100).toFixed(1)}%`;

export type ExitState = {
  /** Gain and peak by the sell quote. */
  pnl: number;
  peak: number;
  now: number;
  /** Typical 1-minute swing of the coin (only needed once the peak reaches TRAIL_FROM). */
  swing: number;
  /** Monitor checks in a row at or under the close line before this one. */
  below: number;
  /** When Claude last chose to hold past the take-profit; null until it first does. */
  lastReviewAt: number | null;
  /** The high since Claude last chose to hold past the take-profit. */
  heldHigh?: number;
  /** When, and at what gain, Claude last chose to hold a losing call; null if never. */
  lossHeldAt?: number | null;
  lossHeldPnl?: number | null;
  /** Seconds since the call's swap ran (for the rotation close). */
  age?: number;
};

/**
 * The call closes once it has been at or under its close line (closeLine) for CONFIRM_CHECKS checks in a row;
 * the result carries the new count. Otherwise:
 * - Take profit: Claude is asked the first time the gain reaches TAKE_PROFIT; after it holds, again every few
 *   minutes, or at once when the gain falls PULLBACK_REVIEW below `heldHigh`.
 * - Cut a loss: Claude is asked once the gain falls to -LOSS_REVIEW; after it holds, again every
 *   LOSS_REVIEW_EVERY_SECS while still that low, or at once when it falls PULLBACK_REVIEW below where it held.
 */
export function exitStep(s: ExitState): ExitStep & { below: number } {
  const { pnl, peak, now, swing, below, lastReviewAt } = s;
  // Close outright at the take-profit (no review, no confirming check: the gain is a real sell quote).
  if (TAKE_PROFIT_CLOSE && pnl >= TAKE_PROFIT) return { step: "close", why: `reached the ${pc(TAKE_PROFIT)} take-profit`, below: 0 };
  const held = lastReviewAt !== null;
  const close = closeLine(peak, swing, held, s.age);
  if (close && pnl <= close.line) {
    if (below + 1 >= CONFIRM_CHECKS) return { step: "close", why: close.why, below: below + 1 };
    return { step: "none", below: below + 1 };
  }
  if (held) {
    if ((s.heldHigh ?? pnl) - pnl >= PULLBACK_REVIEW - 1e-9) return { step: "review", kind: "profit", below: 0 };
    if (now - lastReviewAt >= HOLD_REVIEW_EVERY_SECS) return { step: "review", kind: "profit", below: 0 };
    return { step: "none", below: 0 };
  }
  if (pnl >= TAKE_PROFIT) return { step: "review", kind: "profit", below: 0 };
  if (LOSS_REVIEW !== null && pnl <= -LOSS_REVIEW) {
    const at = s.lossHeldAt ?? null;
    if (at === null) return { step: "review", kind: "loss", below: 0 };
    if (pnl <= (s.lossHeldPnl ?? pnl) - PULLBACK_REVIEW + 1e-9) return { step: "review", kind: "loss", below: 0 };
    if (now - at >= LOSS_REVIEW_EVERY_SECS) return { step: "review", kind: "loss", below: 0 };
  }
  return { step: "none", below: 0 };
}

/** Whether the market price is near enough a line to be worth a sell quote this tick (the quote decides). */
export function worthQuoting(marketPnl: number, storedPeak: number | null, held: boolean, age?: number): boolean {
  const slack = 0.02;
  if (held) return true;
  if (marketPnl >= TAKE_PROFIT - slack) return true;
  if (PROFIT_LOCK_FROM !== null && (marketPnl >= PROFIT_LOCK_FROM - slack || (storedPeak ?? -1) >= PROFIT_LOCK_FROM)) return true;
  const lowest = Math.min(LOSS_REVIEW ?? Infinity, STOP_LOSS ?? Infinity, rotating(age) ? ROTATE_BELOW : Infinity);
  return Number.isFinite(lowest) && marketPnl <= -lowest + slack;
}
