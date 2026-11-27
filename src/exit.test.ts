import { describe, expect, it, vi } from "vitest";
import { exitLine, exitStep, type ExitState } from "./exit";

const T = 1_000_000;
/** The old positional shape: (pnl, peak, lastReviewAt, now, swing, below, heldHigh). */
const step = (pnl: number, peak: number, lastReviewAt: number | null, now: number, swing: number, below: number, heldHigh?: number) =>
  exitStep({ pnl, peak, lastReviewAt, now, swing, below, heldHigh });

describe("fomcvault (default profile): exits as before", () => {
  it("exitLine is the floor until the peak reaches 6%", () => {
    expect(exitLine(0.059, 0)).toBe(0.044);
  });

  it("exitLine then keeps 60% of the peak, or more room for a jumpy coin, never under the floor", () => {
    expect(exitLine(0.1, 0.002)).toBeCloseTo(0.06);
    expect(exitLine(0.1, 0.025)).toBeCloseTo(0.05);
    expect(exitLine(0.1, 0.04)).toBe(0.044);
  });

  it("asks Claude the first time the call reaches the take-profit, not before", () => {
    expect(step(0.049, 0.049, null, T, 0, 0).step).toBe("none");
    expect(step(0.05, 0.05, null, T, 0, 0)).toMatchObject({ step: "review", kind: "profit" });
  });

  it("never closes or reviews a losing call (no stop-loss)", () => {
    expect(step(-0.3, 0.01, null, T, 0, 5).step).toBe("none");
  });

  it("while holding, rides out a dip between 5% and the floor", () => {
    expect(step(0.045, 0.055, T, T + 30, 0, 0, 0.055)).toEqual({ step: "none", below: 0 });
  });

  it("closes only after two checks in a row at or under the line", () => {
    const first = step(0.044, 0.055, T, T + 30, 0, 0);
    expect(first).toEqual({ step: "none", below: 1 });
    expect(step(0.046, 0.055, T, T + 60, 0, first.below).below).toBe(0);
    expect(step(0.043, 0.055, T, T + 60, 0, first.below).step).toBe("close");
    expect(step(0.059, 0.1, T, T + 60, 0.002, 1).step).toBe("close");
  });

  it("while holding, asks again after 5 minutes", () => {
    expect(step(0.07, 0.075, T, T + 299, 0, 0).step).toBe("none");
    expect(step(0.07, 0.075, T, T + 300, 0, 0).step).toBe("review");
  });

  it("while holding, asks again at once after a pullback from the high since the last hold", () => {
    expect(step(0.071, 0.085, T, T + 30, 0, 0, 0.085).step).toBe("none");
    expect(step(0.07, 0.085, T, T + 30, 0, 0, 0.085).step).toBe("review");
  });
});

describe("ridor: stop-loss, loss review, profit lock", async () => {
  vi.resetModules();
  vi.stubEnv("FUND_KEY", "ridor");
  const { exitStep: rStep, worthQuoting } = await import("./exit");
  vi.unstubAllEnvs();
  vi.resetModules();
  const s = (o: Partial<ExitState>) => rStep({ pnl: 0, peak: 0, now: T, swing: 0, below: 0, lastReviewAt: null, ...o });

  it("closes at -15% after two checks in a row", () => {
    expect(s({ pnl: -0.149, peak: 0.02, lossHeldAt: T, lossHeldPnl: -0.12 }).step).toBe("none");
    const first = s({ pnl: -0.15, peak: 0.02 });
    expect(first).toEqual({ step: "none", below: 1 });
    expect(s({ pnl: -0.16, peak: 0.02, below: first.below })).toMatchObject({ step: "close", why: "hit the -15.0% stop-loss" });
  });

  it("asks Claude at -8%, then every hour or after 5 more points down", () => {
    expect(s({ pnl: -0.079 }).step).toBe("none");
    expect(s({ pnl: -0.08 })).toMatchObject({ step: "review", kind: "loss" });
    expect(s({ pnl: -0.1, lossHeldAt: T, lossHeldPnl: -0.08, now: T + 3599 }).step).toBe("none");
    expect(s({ pnl: -0.1, lossHeldAt: T, lossHeldPnl: -0.08, now: T + 3600 })).toMatchObject({ step: "review", kind: "loss" });
    expect(s({ pnl: -0.13, lossHeldAt: T, lossHeldPnl: -0.08, now: T + 60 })).toMatchObject({ step: "review", kind: "loss" });
  });

  it("a call that peaked at +10% closes if it falls back to +3%", () => {
    expect(s({ pnl: 0.03, peak: 0.099, below: 1 }).step).toBe("none");
    expect(s({ pnl: 0.031, peak: 0.12, below: 1 })).toEqual({ step: "none", below: 0 });
    expect(s({ pnl: 0.03, peak: 0.12, below: 1 })).toMatchObject({ step: "close", why: "gave back to 3.0% after a 12.0% peak" });
  });

  it("asks Claude at +20% and, once held, uses the 12% floor", () => {
    expect(s({ pnl: 0.2, peak: 0.2 })).toMatchObject({ step: "review", kind: "profit" });
    expect(s({ pnl: 0.12, peak: 0.2, lastReviewAt: T, below: 1 }).step).toBe("close");
  });

  it("quotes the sell price only near a line", () => {
    expect(worthQuoting(0, null, false)).toBe(false);
    expect(worthQuoting(-0.061, null, false)).toBe(true);
    expect(worthQuoting(0.081, null, false)).toBe(true);
    expect(worthQuoting(0.02, 0.11, false)).toBe(true);
    expect(worthQuoting(0.02, null, true)).toBe(true);
  });
});
