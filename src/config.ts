// Fixed settings for each fund the bot can run on, plus the environment. One process runs one fund,
// picked by FUND_KEY (default fomcvault); each fund gets its own Render worker.

type Profile = {
  fund: { key: string; symbol: string; realm: string; governance: string; bondMint: string; bondAtoms: bigint };
  /** steady: 4- to 6-hour calls on volatile coins, closing at +5% or trailing for more.
   *  swing: few 1- to 2-day calls chasing big moves.
   *  target: 2-day calls on very volatile coins, closed outright at the take-profit (alphasznv2). */
  style: "steady" | "swing" | "target";
  /** The most one call asks for, as a share of the live USDC treasury. A hair under the fund's cap, so a
   *  small treasury move between build and execute doesn't trip SpendingLimitExceeded. */
  sizeShare: number;
  /** Equal slots: each call gets the free USDC divided by the slots not yet taken by the bot's open
   *  calls (capped at sizeShare), so the treasury ends up fully deployed. null = always sizeShare. */
  slots: number | null;
  /** Skip the round, keeping the day's call count, while a call would be smaller than this (USDC). */
  minCallUsdc: number;
  /** The bot's own cap on calls per rolling 24 hours, under the fund's; null = as many as the fund allows. */
  maxCallsPerDay: number | null;
  takeProfit: number;
  holdReviewEverySecs: number;
  /** Ride v2 lets a call close at a loss. Close once the gain is at or under minus this (sell quote,
   *  CONFIRM_CHECKS in a row); null = never close at a loss. */
  stopLoss: number | null;
  /** Ask Claude whether the setup has broken once the gain falls to minus this; null = never. */
  lossReview: number | null;
  /** Once the peak gain reaches profitLockFrom, close if the gain falls back to profitLock, even before
   *  the take-profit review; null = off. */
  profitLockFrom: number | null;
  profitLock: number;
  lockFloor: number;
  trailFrom: number;
  /** While holding, ask Claude again at once when the gain falls this far below its high since Claude
   *  last said hold, instead of waiting for the next timed review. */
  pullbackReview: number;
  maxPump5mPct: number;
  maxRoundTripCost: number;
  /** Skip a coin whose average hourly candle (high - low over close, last 24h) is under this: it
   *  can't reach the take-profit inside a window. */
  minHourlyRange: number;
  minLiquidityUsd: number;
  minVolume24hUsd: number;
  /** At the take-profit, close outright instead of asking Claude (no hold, no trail). */
  takeProfitClose?: boolean;
  /** The most one call asks for, in USDC, on top of sizeShare (the fund's absolute spending limit). */
  maxTradeUsdc?: number;
  /** The most of the bot's own calls open at once; null = no cap. */
  maxOpen?: number | null;
  /** Stop new calls once the bot's own P&L (settled calls, plus every open call counted as a lost bond,
   *  plus the next call's bond) would be at or under minus this, in USD. USDC-bond funds only. */
  hardStopUsd?: number | null;
  /** Share of a winning trade's profit the caller receives (profit share after Ride's 10% fee). */
  callerShare?: number;
  /** Skip a coin whose daily volatility (std of hourly log returns over 24h, times sqrt 24) is under this. */
  minDailyVol?: number | null;
  /** Windows fixed by the profile, in minutes. When set, WINDOWS_MINUTES is ignored (so a shared or missing env var
   *  can't change the call length). */
  windowsMin?: WindowMin[];
  /** Free a stuck slot: once a call has run this long (seconds), close it at or under -rotateBelow (same confirming
   *  checks as the stop-loss), so the next round can open a fresh call. null = off. */
  rotateAfterSecs?: number | null;
  rotateBelow?: number;
  /** No new calls, whatever KILL_SWITCH says; open calls are still watched and settled. */
  noNewCalls?: boolean;
};

const PROFILES: Record<string, Profile> = {
  fomcvault: {
    fund: {
      key: "fomcvault",
      symbol: "FOMC",
      realm: "JBkfmLArRp164zFX5w2sMKyzM7gX1g4XomEgLqLVXTyR",
      governance: "AW9354ircwqjmZNzGY6kzwcA4CqxP3ujcz5ydBMLN3hZ",
      bondMint: "5xD4rmd4Vsw3j35qnC8yQmPbxJ9HSbeiF9VTqoqride",
      bondAtoms: 500_000n * 1_000_000n, // 500K FOMC, 6 decimals
    },
    style: "steady",
    sizeShare: 0.25 * 0.97, // the fund's cap is 25%
    // Owner 2026-11-12: 10 calls a day is 2-3 open at once, so each takes the fund's 25% cap.
    slots: null,
    // Owner 2026-11-12: after a run of losses, fewer and better calls; owner 2026-11-14: at least $100.
    minCallUsdc: 100,
    maxCallsPerDay: 10,
    takeProfit: 0.05,
    holdReviewEverySecs: 5 * 60,
    // Retired by ride-api 2026-11-25 (no new calls); its exits stay as they were.
    stopLoss: null,
    lossReview: null,
    profitLockFrom: null,
    profitLock: 0,
    // The chain lets an early close through only if the sale returns 4% more than the cost
    // (minEarlyProfitBps 400); the 0.4 points cover the price moving and the sale filling worse
    // than quoted while the close is cranked.
    lockFloor: 0.044,
    // Owner 2026-11-10: from 8%, a 6-8% peak was protected only by the 4.4% floor.
    trailFrom: 0.06,
    pullbackReview: 0.015,
    maxPump5mPct: 3, // volatile coins move 1-2% in 5 minutes all the time
    // Owner 2026-11-10: the other caller's best rides (LMAO +79%, Hh3oTa, BELIEVE) cost 1.4-2.8% round trip.
    maxRoundTripCost: 0.025,
    // 72h of rides (2026-11-10): coins under a 4% average hourly range gave 6 rides of 5%+ out of 56;
    // the payouts came from 8%+ coins.
    minHourlyRange: 0.04,
    minLiquidityUsd: 100_000, // the fund itself requires $100K liquidity
    minVolume24hUsd: 150_000, // small runners trade $0.1-0.4M a day
  },
  ridor: {
    fund: {
      key: "ridor",
      symbol: "RDR",
      realm: "9ZVrbuGqK9CydsW7cdqQXGPejyLqjmzveM9x9LXCV3By",
      governance: "ENQeWdjREgaHMgRDVXukrQ1dxFm8nDepPrY3cjgRc1wG",
      bondMint: "12nord6GuoXXzjuCanmu6RGDgd4LatVbzPBQep5rride",
      bondAtoms: 2_500_000n * 1_000_000n, // 2.5M RDR, 6 decimals
    },
    style: "swing",
    sizeShare: 0.2 * 0.97, // the fund's cap is 20%
    slots: null,
    // Owner 2026-11-27: at least $100 a call; owner 2026-12-02: $95 (a treasury of about $490). The caller's loss stops at the bond
    // (~$7.70) while 40% of a win grows with size, so tiny calls can't pay for the bonds they risk.
    minCallUsdc: 95,
    // Owner 2026-12-02: 4 bonds left (10M RDR), so at most 2 a day: learn from the first before spending the rest.
    // (2026-11-27 to -30 it was 8, and 8 calls went out in the first 28 hours.)
    maxCallsPerDay: 2,
    takeProfit: 0.2,
    holdReviewEverySecs: 15 * 60,
    // Owner 2026-11-27, from replaying the 29 Ridor calls on 5-minute candles: a -6% stop would have cut
    // 3 of the 8 runners that reached +20% (DOPE, Leonida and LMAO! dipped 8-15% first); -15% kept all 8
    // and still cut the -17% to -25% losers. Past ~-9% the caller has lost the whole bond anyway.
    stopLoss: 0.15,
    // 2026-12-02: no -8% review. On 8%+ hourly-range coins -8% is under one hourly candle; it cut JOB
    // (2026-11-28) at -8.3% just before it ran to +30%.
    lossReview: null,
    // 2026-12-02 replay of the 18 calls on 8%+ hourly-range coins (5-minute closes, 3% costs): locking +3%
    // after a +10% peak left 3 of 18 winners (-4.4% a call); +5% after +15% left 8 of 18 (+2.8% a call).
    profitLockFrom: 0.15,
    profitLock: 0.05,
    lockFloor: 0.12,
    // Owner 2026-11-10: WEALTH peaked at 20.2% and closed at 10.5% with Claude asked only every 15 minutes.
    trailFrom: 0.25,
    pullbackReview: 0.05,
    maxPump5mPct: 4,
    maxRoundTripCost: 0.03, // owner 2026-11-08: small next to the 20%+ moves it chases
    // 2026-12-02, all 41 Ridor calls: coins with an 8%+ average hourly range at entry won 9 of 18 (+6.6% a
    // call); under 8%, 3 of 23 (-8.1% a call), and 8 of the 12 calls of 2026-11-27..30 were under 8%
    // (CATE, AVA, MPLX, VINE ~3%). Same lesson as fomcvault, where the payouts came from 8%+ coins.
    minHourlyRange: 0.08,
    minLiquidityUsd: 50_000, // the fund allows $20K; calls are ~$120
    minVolume24hUsd: 250_000,
  },
  // Owner 2026-12-11: a fresh start on AlphaSzn v2 after Ridor lost its treasury. USDC bond, so the bot keeps its
  // own P&L in dollars. Numbers below from replaying 3,298 Ride calls (all vaults, to 2026-12-01) on 15-minute
  // paths with this fund's payout (see DESIGN.md "AlphaSzn").
  alphaszn: {
    fund: {
      key: "alphasznv2",
      symbol: "ASZN",
      realm: "9EdeFQbmGoWDU99L7WaTymJSJ8Zyokad1g8fn79YmcVh",
      governance: "BmwJ3Pu7ZYKPj8ZfJwQVzkEzvMXtDkyUMjTQEzWY3SnL",
      bondMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
      bondAtoms: 10_000_000n, // $10, fixed
    },
    style: "target",
    // Owner 2026-12-11: 3-day calls, the fund's longest (alphasznv2 calls of 259,200 s on record). Fixed here: the first
    // deploy read the shared WINDOWS_MINUTES (ALPHASZN_WINDOWS_MINUTES was never set on Render) and opened 6-hour calls.
    // Replay, 449 high-vol calls that lasted 3+ days, closed at +20%: $10.9 a call at 72h, $10.3 at 48h, $8.3 at 24h.
    windowsMin: [4320],
    // The fund's spending limit is an absolute $300 a trade; the bond is fixed, so the caller risks $10 whatever the
    // size and every call should take the most the fund allows. Treasury ~$732 on 2026-12-11.
    sizeShare: 0.97,
    maxTradeUsdc: 300,
    slots: null,
    // Replay (high-vol coins, +20% take-profit): $10.5 a call at $250, $7 at $200, $3.5 at $150, $0.2 at $100.
    minCallUsdc: 200,
    // Rotation (below) makes ~2.1 calls a slot-day in the replay, ~4.2 a day on 2 slots; 6 leaves room for that.
    // The hard stop still bounds the loss at $200.
    maxCallsPerDay: 6,
    maxOpen: 2,
    // Owner 2026-12-11: stop at a $200 loss; never lose the whole balance.
    hardStopUsd: 200,
    callerShare: 0.9 * 0.9, // 90% profit share, less Ride's 10% fee (checked against 9 settled alphasznv2 payouts)
    // Replay, 1,637 calls on coins with 14.5%+ daily vol: closing at +20% made $12.3 a call (trimmed of the top 1%),
    // the best of +10..40% and of trailing exits (trail from 20% keeping 75%: $10.4; hold to the end: $8.4).
    takeProfit: 0.2,
    takeProfitClose: true,
    holdReviewEverySecs: 15 * 60,
    // Owner 2026-12-11: any call down 40% closes (was 30% the same day). The caller's loss stops at the $10 bond from
    // about -3.3% on a $300 trade, so this stop limits the fund's loss, not the bot's P&L.
    // Owner 2026-12-18: off while winding down ("close at +20%, else let them run"); the calls end at their window.
    stopLoss: null,
    // Owner 2026-12-15: don't sit 3 days in a dead call. Replay (same 1,637 calls, 2 slots each refilled with an average
    // call): closing from 12h on at -10% made $25.6 a slot-day against $18.3 holding (both halves of the data ~$25.7);
    // 6h -10% $23.4, 12h -5% $24.2, 12h -15% $23.5, 24h -10% $23.1. A call 12h+ in at -10% reaches +20% only ~1 in 8
    // times, and its $10 bond is already lost, so the slot is worth more on a fresh call.
    // (Selling a call that ran to +8-15% and fell back at its next bounce to +3-8% lost $2-6 a call: most of those
    // went on to +20%. Not used.)
    // Owner 2026-12-18: off. The bot is winding down: no new calls, and the open calls close only at +20%.
    rotateAfterSecs: null,
    rotateBelow: 0.1,
    noNewCalls: true,
    lossReview: null,
    profitLockFrom: null,
    profitLock: 0,
    lockFloor: 0.2,
    trailFrom: 1,
    pullbackReview: 0.05,
    maxPump5mPct: 4,
    maxRoundTripCost: 0.03, // replay at 3% costs still $11 a call
    minHourlyRange: 0,
    // Replay by daily-vol quartile: under 6.3% lost $5.4 a call, 6.3-14.5% about even, 14.5-33% +$8, 33%+ +$20.
    minDailyVol: 0.145,
    minLiquidityUsd: 100_000,
    minVolume24hUsd: 250_000,
  },
};

const FUND_KEY = process.env.FUND_KEY?.trim() || "fomcvault";
const P = PROFILES[FUND_KEY];
if (!P) throw new Error(`FUND_KEY "${FUND_KEY}": use one of ${Object.keys(PROFILES).join(", ")}`);

export const FUND = P.fund;
export const STYLE = P.style;
export const MAX_CALLS_PER_DAY = P.maxCallsPerDay;
export const MAX_OPEN = P.maxOpen ?? null;
export const NO_NEW_CALLS = P.noNewCalls ?? false;
export const HARD_STOP_USD = P.hardStopUsd ?? null;
export const CALLER_SHARE = P.callerShare ?? null;
export const MAX_TRADE_USDC = P.maxTradeUsdc ?? Infinity;
export const TAKE_PROFIT_CLOSE = P.takeProfitClose ?? false;
export const MIN_DAILY_VOL = P.minDailyVol ?? null;
export const ROTATE_AFTER_SECS = P.rotateAfterSecs ?? null;
export const ROTATE_BELOW = P.rotateBelow ?? 0;

export const PROGRAMS = {
  sowellGov: "soGovSpYWEyohCPzQu3cwKrvBDBqL4kCbj3kBXvD8LW",
  tradeExecutor: "tRADeQ3SJVHnFXv1rpwZzVt5HE6DWDu4J6cH34Md6ZA",
} as const;

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Windows the code supports, in minutes. Which ones the bot may pick is set by WINDOWS_MINUTES
 *  (the fund must accept them: fomcvault allowed up to 6h, ridor allows up to 3 days). */
export const SUPPORTED_WINDOWS_MIN = [60, 240, 360, 1440, 2880, 4320] as const;
export type WindowMin = (typeof SUPPORTED_WINDOWS_MIN)[number];

export const SIZE_SHARE = P.sizeShare;
export const SLOTS = P.slots;
export const MIN_CALL_USDC = P.minCallUsdc;
/** Owner 2026-11-10: equal slots only once the free USDC is at least this; under it, each call takes the
 *  fund's cap (slots made calls of $15-20 on a few hundred dollars). */
export const SLOTS_FROM_USDC = 1200;
/** Gains for early closing are measured by Jupiter's quote for selling the whole position, not the
 *  market price: the chain checks what the sale returns. */
/** Once the position would sell for this much more than it cost, Claude decides: close now or keep holding. */
export const TAKE_PROFIT = P.takeProfit;
export const STOP_LOSS = P.stopLoss;
export const LOSS_REVIEW = P.lossReview;
/** After Claude holds a losing call, ask again this often while it stays under -LOSS_REVIEW (or at once
 *  if it falls another PULLBACK_REVIEW). */
export const LOSS_REVIEW_EVERY_SECS = 60 * 60;
export const PROFIT_LOCK_FROM = P.profitLockFrom;
export const PROFIT_LOCK = P.profitLock;
/** While holding past TAKE_PROFIT, ask Claude again this often. */
export const HOLD_REVIEW_EVERY_SECS = P.holdReviewEverySecs;
/** While holding past TAKE_PROFIT, close if the gain falls to this. (v1 bets, e.g. fomcvault's, can't
 *  close early under +4%, minEarlyProfitBps 400; Ride v2 bets can close at any gain or loss.) */
export const LOCK_FLOOR = P.lockFloor;
/** Trailing starts once the peak gain reaches this; below it only the floor closes a held call. */
export const TRAIL_FROM = P.trailFrom;
/** While holding, a fall of this much from the high since the last hold asks Claude again at once. */
export const PULLBACK_REVIEW = P.pullbackReview;
/** Trailing keeps this share of the peak gain (a 10% peak closes at 6%)... */
export const TRAIL_KEEP = 0.6;
/** ...or allows this many of the coin's typical 1-minute swings below the peak, whichever leaves more room. */
export const TRAIL_SWINGS = 2;
/** A floor or trail close fires only after this many monitor checks in a row under the line, so a wick doesn't sell. */
export const CONFIRM_CHECKS = 2;
/** Skip a token that moved less than this (%) over 1h, 6h and 24h alike: tokenized stocks and pegged
 *  tokens that can't move enough to pay for the swap. */
export const MIN_MOVE_PCT = 2;
/** Skip a token that rose more than this (%) in the last 5 minutes: buying right after a jump lost the most. */
export const MAX_PUMP_5M_PCT = P.maxPump5mPct;
/** Skip a token whose buy-and-sell-back at the call's size costs more than this, all in. */
export const MAX_ROUND_TRIP_COST = P.maxRoundTripCost;
export const MIN_HOURLY_RANGE = P.minHourlyRange;
/** Liquidity tiers for mixing the shortlist (large / mid / small caps), in USD. */
export const LARGE_CAP_LIQUIDITY = 5_000_000;
export const MID_CAP_LIQUIDITY = 1_000_000;
/** Added to Jupiter's quoted round trip for what the quote doesn't show (executor tip, drift between
 *  quote and execution). Measured buy legs on liquid tokens cost 0-0.3% against 0.02-0.06% quotes. */
export const ROUND_TRIP_OVERHEAD = 0.0015;

/** Never called: stablecoins and the bond coin itself. */
export const SKIP_MINTS = new Set([
  USDC_MINT,
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH", // USDG
  "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH", // CASH
  "A1KLoBrKBde8Ty9qtNQUtq3C2ortoC3u7twggz7sEto6", // USDY
  "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", // EURC
  // Owner 2026-12-02: SI, Token-2022 with a 1% transfer fee, which Ride doesn't support (the 2026-11-27
  // call failed with "Could not assemble the trade tx"). Any transfer-fee coin is also skipped by
  // Chain.hasTransferFee; this keeps SI out even if that check can't run.
  "DEW9dSN6QpWyNthphCpMmAbZP1Q4cEKR9xQXAri98WDP", // SI
  FUND.bondMint,
]);

export const MODEL = "claude-sonnet-5-5";
export const DECIDE_EVERY_MS = 15 * 60_000;
export const MONITOR_EVERY_MS = 30_000;
export const MIN_LIQUIDITY_USD = P.minLiquidityUsd;
export const MIN_VOLUME_24H_USD = P.minVolume24hUsd;
export const SHORTLIST_SIZE = 5;

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}
const opt = (name: string) => process.env[name]?.trim() || undefined;

/** "60,240" -> [60, 240]; only supported windows, at least one. */
export function parseWindows(raw: string): WindowMin[] {
  const out = [...new Set(raw.split(",").map((x) => Number(x.trim())))].filter((m): m is WindowMin =>
    (SUPPORTED_WINDOWS_MIN as readonly number[]).includes(m),
  );
  if (!out.length) throw new Error(`WINDOWS_MINUTES "${raw}": use any of ${SUPPORTED_WINDOWS_MIN.join(", ")}`);
  return out.sort((a, b) => a - b);
}

export function loadEnv() {
  const dryRun = process.env.DRY_RUN === "true";
  return {
    dryRun,
    killSwitch: process.env.KILL_SWITCH === "true",
    windowsMin: P.windowsMin ?? parseWindows(process.env.WINDOWS_MINUTES ?? "60"),
    rpcUrl: need("RPC_URL"),
    rideApi: (opt("RIDE_API_URL") ?? "https://ride-api.fly.dev").replace(/\/+$/, ""),
    birdeyeKey: need("BIRDEYE_API_KEY"),
    jupiterKey: opt("JUPITER_API_KEY"),
    anthropicKey: need("ANTHROPIC_API_KEY"),
    // A dry run only needs the wallet's address; a live run needs the secret key.
    keypair: dryRun ? opt("BOT_KEYPAIR") : need("BOT_KEYPAIR"),
    walletAddress: opt("BOT_WALLET"),
    databaseUrl: dryRun ? opt("DATABASE_URL") : need("DATABASE_URL"),
    telegramToken: opt("TELEGRAM_BOT_TOKEN"),
    telegramChat: opt("TELEGRAM_CHAT_ID"),
  };
}
export type Env = ReturnType<typeof loadEnv>;
