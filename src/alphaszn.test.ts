import { afterAll, describe, expect, it, vi } from "vitest";
import { callerPnlUsd } from "./bond";
import { dailyVol, offHigh } from "./rules";
import { ledgerOf, type CallRow } from "./store";

describe("alphaszn profile", async () => {
  vi.resetModules();
  vi.stubEnv("FUND_KEY", "alphaszn");
  const c = await import("./config");
  const { exitStep, worthQuoting } = await import("./exit");
  afterAll(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is the USDC-bond alphasznv2 fund with a $200 hard stop", () => {
    expect(c.FUND.key).toBe("alphasznv2");
    expect(c.FUND.realm).toBe("9EdeFQbmGoWDU99L7WaTymJSJ8Zyokad1g8fn79YmcVh");
    expect(c.FUND.bondMint).toBe(c.USDC_MINT);
    expect(c.FUND.bondAtoms).toBe(10_000_000n);
    expect(c.HARD_STOP_USD).toBe(200);
    expect(c.MAX_TRADE_USDC).toBe(300);
    expect(c.STOP_LOSS).toBe(0.4);
    expect(c.TAKE_PROFIT).toBe(0.2);
    expect(c.CALLER_SHARE).toBeCloseTo(0.81);
  });

  it("closes at once at +20%, without asking Claude", () => {
    expect(exitStep({ pnl: 0.199, peak: 0.199, now: 0, swing: 0, below: 0, lastReviewAt: null }).step).toBe("none");
    expect(exitStep({ pnl: 0.2, peak: 0.2, now: 0, swing: 0, below: 0, lastReviewAt: null })).toMatchObject({ step: "close" });
  });

  it("closes at -40% after two checks in a row, and rides out anything above", () => {
    expect(exitStep({ pnl: -0.39, peak: 0.1, now: 0, swing: 0, below: 3, lastReviewAt: null })).toEqual({ step: "none", below: 0 });
    expect(exitStep({ pnl: -0.4, peak: 0.1, now: 0, swing: 0, below: 0, lastReviewAt: null })).toEqual({ step: "none", below: 1 });
    expect(exitStep({ pnl: -0.41, peak: 0.1, now: 0, swing: 0, below: 1, lastReviewAt: null })).toMatchObject({ step: "close" });
    // rotation: from 12h on, -10% closes (after the same two checks); before 12h it doesn't
    const base = { peak: 0.05, now: 0, swing: 0, lastReviewAt: null };
    expect(exitStep({ ...base, pnl: -0.15, below: 1, age: 11.9 * 3600 })).toEqual({ step: "none", below: 0 });
    expect(exitStep({ ...base, pnl: -0.09, below: 1, age: 13 * 3600 })).toEqual({ step: "none", below: 0 });
    expect(exitStep({ ...base, pnl: -0.1, below: 0, age: 13 * 3600 })).toEqual({ step: "none", below: 1 });
    expect(exitStep({ ...base, pnl: -0.15, below: 1, age: 13 * 3600 })).toMatchObject({ step: "close", why: expect.stringContaining("freeing the slot") });
  });

  it("gets a sell quote near either line only", () => {
    expect(worthQuoting(0.0, null, false)).toBe(false);
    expect(worthQuoting(0.185, null, false)).toBe(true);
    expect(worthQuoting(-0.285, null, false)).toBe(false);
    expect(worthQuoting(-0.385, null, false)).toBe(true);
    expect(worthQuoting(-0.085, null, false, 11 * 3600)).toBe(false);
    expect(worthQuoting(-0.085, null, false, 12 * 3600)).toBe(true);
  });
});

describe("callerPnlUsd ($10 USDC bond, 81% share)", () => {
  const BOND = 10_000_000n;
  it("pays 81% of a profit", () => expect(callerPnlUsd(60_000_000n, BOND, 0.81)).toBeCloseTo(48.6));
  it("loses the loss plus 10% of the rest of the bond on a small loss", () => expect(callerPnlUsd(-4_000_000n, BOND, 0.81)).toBeCloseTo(-4.6));
  it("loses the whole bond, no more, on a big loss", () => expect(callerPnlUsd(-90_000_000n, BOND, 0.81)).toBe(-10));
  it("break-even keeps the bond", () => expect(callerPnlUsd(0n, BOND, 0.81)).toBe(0));
});

describe("dailyVol and offHigh", () => {
  const k = (c: number, h = c) => ({ t: 0, o: c, h, l: c, c, v: 0 });
  it("is the sample std of hourly log returns times sqrt(24)", () => {
    const cs = [k(1), k(Math.E ** 0.1), k(1), k(Math.E ** 0.1)];
    // returns +0.1, -0.1, +0.1: mean 1/30, sample std sqrt(((2/30)^2*2 + (4/30)^2)/2)
    expect(dailyVol(cs)).toBeCloseTo(Math.sqrt(((2 / 30) ** 2 * 2 + (4 / 30) ** 2) / 2) * Math.sqrt(24), 9);
    expect(dailyVol([k(1)])).toBe(0);
  });
  it("offHigh is the last close against the highest high", () => {
    expect(offHigh([k(1, 2), k(1.2)])).toBeCloseTo(-0.4);
    expect(offHigh([])).toBeNull();
  });
});

describe("ledgerOf", () => {
  const row = (o: Partial<CallRow>): CallRow => ({ status: "resolved", proposalPk: "p", callerPnlUsd: null, solCostUsd: null, ...o }) as CallRow;
  it("sums the bot's P&L less network costs and counts calls still unsettled", () => {
    const l = ledgerOf([
      row({ callerPnlUsd: 48.6, solCostUsd: 2 }),
      row({ callerPnlUsd: -10, solCostUsd: 2 }),
      row({ status: "open", solCostUsd: 2 }),
      row({ status: "failed", proposalPk: null }), // never built: not counted
      row({ status: "failed", solCostUsd: 1 }), // built, swap never ran: its cost counts
    ]);
    expect(l.realizedUsd).toBeCloseTo(48.6 - 10 - 7);
    expect(l).toMatchObject({ settled: 2, wins: 1, unsettled: 1 });
  });
});

describe("alphaszn windows", () => {
  it("are 3 days whatever WINDOWS_MINUTES says", async () => {
    vi.resetModules();
    vi.stubEnv("FUND_KEY", "alphaszn");
    vi.stubEnv("WINDOWS_MINUTES", "360");
    for (const k of ["RPC_URL", "BIRDEYE_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(k, "x");
    vi.stubEnv("DRY_RUN", "true");
    const { loadEnv } = await import("./config");
    expect(loadEnv().windowsMin).toEqual([4320]);
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
