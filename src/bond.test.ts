import { describe, expect, it } from "vitest";
import type { BetAccount, ReceiptAccount } from "@realms-today/sowell-governance";
import { bondState, splitV2Bond } from "./bond";

const BOND = 2_500_000_000_000n; // 2.5M RDR, 6 decimals
// Price: usdc atoms = bond atoms * num / den. $3.09 per million RDR: 1e12 RDR atoms = 3.09e6 USDC atoms,
// so num / den = 3.09e-6 = 309 / 100_000_000 (one bond = $7.725).
const NUM = 309n, DEN = 100_000_000n;

const bet = (o: Partial<BetAccount>) => ({ version: 1, cancelled: false, pnlSet: true, pnlUsdc: 0n, bondPriceNum: NUM, bondPriceDen: DEN, ...o }) as BetAccount;
const receipt = (o: Partial<ReceiptAccount> = {}) => ({ amount: BOND, isWithdrawn: false, ...o }) as ReceiptAccount;

describe("splitV2Bond (mirrors sowell-gov)", () => {
  it("matches the program's own test vectors", () => {
    expect(splitV2Bond(1_000n, 0n, 1n, 1n)).toEqual({ caller: 1_000n, treasury: 0n, ride: 0n });
    expect(splitV2Bond(1_000n, -400n, 1n, 1n)).toEqual({ caller: 540n, treasury: 400n, ride: 60n });
    expect(splitV2Bond(1_000n, -1_000n, 1n, 1n)).toEqual({ caller: 0n, treasury: 1_000n, ride: 0n });
    expect(splitV2Bond(10n, -1n, 3n, 1n)).toEqual({ caller: 9n, treasury: 1n, ride: 0n });
  });
});

describe("bondState", () => {
  it("claims the whole bond after a win", () => {
    expect(bondState(bet({ pnlUsdc: 16_480_000n }), receipt())).toEqual({ state: "claim", tokens: BOND, cancelled: false });
  });

  it("claims what is left after a small loss ($4 of a ~$7.73 bond)", () => {
    const s = bondState(bet({ pnlUsdc: -4_000_000n }), receipt());
    expect(s.state).toBe("claim");
    if (s.state === "claim") expect(Number(s.tokens) / 1e12).toBeCloseTo(((7.725 - 4) / 7.725) * 2.5 * 0.9, 2);
  });

  it("leaves a loss bigger than the bond to the crank", () => {
    expect(bondState(bet({ pnlUsdc: -12_000_000n }), receipt()).state).toBe("settled");
  });

  it("refunds a cancelled call in full", () => {
    expect(bondState(bet({ cancelled: true, pnlSet: false, bondPriceDen: 0n }), receipt())).toEqual({ state: "claim", tokens: BOND, cancelled: true });
  });

  it("waits until PnL and the bond price are recorded", () => {
    expect(bondState(bet({ pnlSet: false }), receipt()).state).toBe("wait");
    expect(bondState(bet({ bondPriceDen: 0n }), receipt()).state).toBe("wait");
  });

  it("does nothing when already claimed, closed, or a v1 bet", () => {
    expect(bondState(bet({}), receipt({ isWithdrawn: true })).state).toBe("settled");
    expect(bondState(null, null).state).toBe("settled");
    expect(bondState(bet({ version: 0 }), receipt()).state).toBe("settled");
  });
});
