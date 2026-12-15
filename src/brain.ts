// The AI half of the brain: Claude picks one token and a window from the shortlist, or passes.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  HOLD_REVIEW_EVERY_SECS,
  LOSS_REVIEW_EVERY_SECS,
  LOCK_FLOOR,
  LOSS_REVIEW,
  MAX_CALLS_PER_DAY,
  PROFIT_LOCK,
  PROFIT_LOCK_FROM,
  STOP_LOSS,
  ROTATE_AFTER_SECS,
  ROTATE_BELOW,
  PULLBACK_REVIEW,
  MODEL,
  STYLE,
  TAKE_PROFIT,
  TRAIL_FROM,
  TRAIL_KEEP,
  TRAIL_SWINGS,
  type WindowMin,
} from "./config";
import type { Candle, ListToken } from "./market";
import type { Tier } from "./rules";

/** Candles of one timeframe, oldest first, with the label Claude sees ("15m", "1h", ...). */
export type Chart = { label: string; candles: Candle[] };

export type Candidate = {
  token: ListToken;
  charts: Chart[];
  /** All-in round-trip swap cost at the call's size (0.004 = 0.4%). */
  roundTripCost: number;
  tier: Tier;
  /** Average hourly candle range over the last 24h (0.02 = 2%). */
  hourlyRange: number;
  /** USD volume per hour over the last 6h vs the 18h before (1.5 = 50% more); null if unknown. */
  volumeTrend: number | null;
  /** Std of hourly log returns over the last 24h, times sqrt(24) (0.2 = 20%); target style only. */
  dailyVol?: number;
  /** Last close vs the highest high of the last 7 days (-0.4 = 40% under); target style only. */
  offHigh7d?: number | null;
};
/** One of the bot's calls still inside its window; pnl from the market price, null if unpriced. */
export type OpenCall = { symbol: string; minutesLeft: number; pnl: number | null };
export type Decision =
  | { action: "trade"; mint: string; symbol: string; durationSecs: number; reason: string }
  | { action: "pass"; reason: string };

const hours = (m: number) =>
  m % 60 ? `${m} minutes` : m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : `${m / 60} hour${m === 60 ? "" : "s"}`;

function system(windows: WindowMin[]): string {
  return STYLE === "swing" ? swingSystem(windows) : STYLE === "target" ? targetSystem(windows) : steadySystem(windows);
}

/** alphasznv2: fixed $10 USDC bond, 90% profit share, calls closed outright at the take-profit or the stop. */
function targetSystem(windows: WindowMin[]): string {
  return `You pick calls for an autonomous caller on a community trading vault on Solana.
Each call has the vault buy one token with about $300 of USDC and sell it back after ${windows.map(hours).join(" or ")}. The caller puts up a $10 bond: on a profit it keeps the bond and earns 81% of the trade's profit; on a loss the bond covers the vault's loss, so the most a call can cost the caller is $10.
A call closes automatically the moment it is up ${TAKE_PROFIT * 100}% (about +$48 for the caller), or if it falls ${(STOP_LOSS ?? 0) * 100}%${ROTATE_AFTER_SECS !== null ? `, or if it is still down ${ROTATE_BELOW * 100}% or more after ${ROTATE_AFTER_SECS / 3600} hours (a call that has not moved by then rarely reaches the target, so it makes room for a fresh one). Pick coins likely to move within the first half-day` : ""}. Otherwise it is sold when the window ends.
Calls are Up only. So the only question is: which candidate's price is most likely to rise ${TAKE_PROFIT * 100}% above where you buy at some point in the window? A dip on the way does not matter; a coin that never gets there costs $10.
What a replay of 3,298 past calls on this platform showed (use it, don't recite it):
- Volatility pays. Coins moving under 6% a day lost money whatever the exit; the most volatile quarter paid best. Every candidate here already moves 14.5%+ a day; among them, more movement is better, not worse.
- Coins sitting 40%+ under their 7-day high touched +20% most often (60% of calls), and coins down 20%+ on the day did well too: volatile coins snap back. Coins up 50%+ on the day also paid, through continuation.
- The weakest calls were coins grinding up 0-50% on the day in the middle of a run, and coins pinned at their 7-day high.
Each candidate shows its daily volatility, how far it is under its 7-day high, its changes, hourly and 4-hour closes, hourly volumes and the round-trip swap cost.
Call the best candidate most rounds: a fair pick has paid on average in this vault's terms. Pass only when every candidate looks broken: a likely rug or a collapse with no buyers at all (volume vanished, every bounce sold), or a coin that is clearly dead.
${MIX}`;
}

function swingSystem(windows: WindowMin[]): string {
  return `You run a small, high-risk autonomous trading experiment on Solana.
Each call buys one token with USDC, holds it for a fixed window (${windows.map(hours).join(" or ")}), then sells it back to USDC.
Profit is only what comes back minus what went in. ${exitRules()}
The goal is big moves: pick the candidate most likely to rise ${TAKE_PROFIT * 100}% or more within the window. A loss is acceptable when the upside was large.
The vault wants its ${MAX_CALLS_PER_DAY ?? "few"} calls a day used: call the best candidate most rounds. Pass only when every candidate is clearly broken: collapsing on every timeframe with no buyers, a likely rug, or a vertical spike sitting at its top on fading volume.
If a call is up ${TAKE_PROFIT * 100}% before the window ends, you are asked whether to close it early or keep holding.
You get a shortlist of liquid tokens with strong recent momentum, with hourly and 4-hour candles.
Look for momentum with room to run: a breakout from a long base or range, a strong trend making higher highs and higher lows, or a clean reclaim after a deep pullback, with rising volume behind it.
Avoid tokens that are already extended far above every recent range after a vertical move with fading volume, and tokens bleeding on every timeframe.
${windows.length > 1 ? "Pick the longer window only when the move clearly needs time to develop, the shorter one when it is already under way. " : ""}Each candidate shows its round-trip swap cost.
${MIX}`;
}

function steadySystem(windows: WindowMin[]): string {
  return `You run an autonomous caller on a community trading vault on Solana.
Each call buys one token with USDC, holds it for a fixed window (${windows.map(hours).join(" or ")}), then sells it back to USDC. There is no stop-loss.
Calls pay through the early close: once a call is up ${TAKE_PROFIT * 100}%, it can be closed early or held for more. Coins moving under 4% an hour almost never get there, while coins moving 8%+ an hour paid nearly all the profit.
The shortlist holds only volatile coins (each shows its average hourly range), with no fresh 5-minute spike and none still bleeding on the 6h and 24h, with 15-minute and hourly candles and the round-trip swap cost.
Calls are limited to ${MAX_CALLS_PER_DAY ?? "a few"} a day and each is a large share of the vault, so be selective. A recent run of losses came from volatile coins that kept falling for the whole window and ended down 10-30%; avoiding those matters more than catching every move.
Call only when the setup is clearly up: higher lows on the hourly chart, the 15-minute chart holding above its recent lows, and volume rising on up candles. Good setups: a breakout from a range with volume coming in, or a clean bounce off a level that held before. Pass on anything else: a coin making lower highs, one that just spiked and is fading from its top, one sitting at a high after a vertical move, or a coin whose only appeal is that it moves a lot. Passing is normal; a round with no clear setup should pass.
Pick the shorter window unless the move clearly needs longer: a call that fails to move early tends to keep falling.
${MIX}`;
}

/** How a call can end before its window, as Claude is told when picking one. */
function exitRules(): string {
  if (STOP_LOSS === null) return "There is no stop-loss.";
  const parts = [`A call is sold automatically if it falls ${STOP_LOSS * 100}%`];
  if (LOSS_REVIEW !== null) parts.push(`and you are asked whether to cut it once it is down ${LOSS_REVIEW * 100}%`);
  let out = `${parts.join(" ")}.`;
  if (PROFIT_LOCK_FROM !== null) out += ` A call that has been up ${PROFIT_LOCK_FROM * 100}% is sold if it falls back to +${PROFIT_LOCK * 100}%.`;
  // 2026-11-27..30 this said "so pick setups that can survive a dip", and Claude read it as "pick calm coins"
  // (CATE, AVA: "a tight hourly range, so it can survive a dip"), the kind that lost.
  return `${out} Every candidate moves a lot each hour: that volatility is what makes a 20% move possible, so don't favour the calmer ones. Expect dips of 8-15% on the way up; pick the coin whose trend and volume are strong enough to carry it through one.`;
}

const MIX = `You also see the calls already open. Calls that move together win or lose together, so spread the risk: never pick a coin likely to move with an open call (same narrative or sector, or another wrapper of the same asset), and balance sizes, adding a mid or small cap when the open calls are large caps and the other way round. Every call should be a real opportunity, not a filler.`;

const pct = (x: number | null) => (x === null ? "n/a" : `${x.toFixed(2)}%`);
const usd = (x: number) => (x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${Math.round(x / 1e3)}K`);
const closes = (cs: Candle[]) => cs.map((c) => Number(c.c.toPrecision(5))).join(", ");
const vols = (cs: Candle[]) => cs.map((c) => Math.round(c.v)).join(", ");

/** The first chart with closes and volumes, the rest with closes only. */
const chartLines = (charts: Chart[], indent: string) =>
  charts.flatMap(({ label, candles }, i) => [
    `${indent}last ${candles.length} ${label} closes: ${closes(candles)}`,
    ...(i === 0 ? [`${indent}last ${candles.length} ${label} volumes: ${vols(candles)}`] : []),
  ]);

export function describe(cands: Candidate[]): string {
  return cands
    .map(({ token: t, charts, roundTripCost, tier, hourlyRange, volumeTrend, dailyVol, offHigh7d }, i) =>
      [
        `${i + 1}. ${t.symbol} (${tier} cap) — price $${t.price.toPrecision(5)}, liquidity ${usd(t.liquidity)}, 24h volume ${usd(t.volume24h)}, round-trip cost ~${(roundTripCost * 100).toFixed(2)}%, average hourly range ${(hourlyRange * 100).toFixed(1)}%${dailyVol === undefined ? "" : `, daily volatility ${(dailyVol * 100).toFixed(1)}%`}${offHigh7d === undefined || offHigh7d === null ? "" : `, ${(-offHigh7d * 100).toFixed(0)}% under its 7-day high`}${volumeTrend === null ? "" : `, hourly volume last 6h vs the 18h before: ${volumeTrend.toFixed(2)}x`}`,
        `   change 5m ${pct(t.change5m)}, 1h ${pct(t.change1h)}, 6h ${pct(t.change6h)}, 24h ${pct(t.change24h)}`,
        ...chartLines(charts, "   "),
      ].join("\n"),
    )
    .join("\n\n");
}

export function describeOpen(open: OpenCall[]): string {
  if (!open.length) return "Open calls: none.";
  const line = (o: OpenCall) =>
    `- ${o.symbol}: ${o.pnl === null ? "price n/a" : `${o.pnl >= 0 ? "+" : ""}${(o.pnl * 100).toFixed(1)}%`}, ${Math.round(o.minutesLeft)} minutes left`;
  return ["Open calls:", ...open.map(line)].join("\n");
}

export type HoldReview = {
  symbol: string;
  pnl: number;
  peakPnl: number;
  minutesLeft: number;
  charts: Chart[];
};

const REVIEW_SYSTEM = `You manage one open call in a small autonomous trading experiment on Solana: a token bought with USDC, sold back automatically when its window ends.
Gains are what selling the whole position would return now, after swap costs. It is up at least ${TAKE_PROFIT * 100}%. Decide whether to close it now and lock the gain, or keep holding for a higher price.
If you hold, you are asked again in ${HOLD_REVIEW_EVERY_SECS / 60} minutes, or at once if the gain falls ${PULLBACK_REVIEW * 100} points below where it is now (or below any higher point it reaches). Meanwhile the call is closed automatically if its gain stays at ${LOCK_FLOOR * 100}% or below for a minute.
Once its peak reaches ${TRAIL_FROM * 100}%, it is also closed if the gain stays for a minute below ${TRAIL_KEEP * 100}% of the peak (or ${TRAIL_SWINGS} typical 1-minute swings under it, whichever is lower).
${STOP_LOSS === null ? "An early close is only possible while the gain is above 4%; once it falls below, the call can only be sold at the end of its window, at whatever the price is then.\n" : ""}${STYLE === "swing" ? "This is a high-risk vault chasing big moves: pullbacks of several points are normal, and a strong trend is worth holding for a much larger gain. " : "Small pullbacks after a move are normal. "}Hold when the trend is still up (higher lows, steady or rising volume, no sharp rejection from the high). Close when the move is stalling, reversing, or spiking on fading volume, or when little time is left.`;

const LOSS_SYSTEM = `You manage one open call in a small, high-risk autonomous trading experiment on Solana: a token bought with USDC, sold back automatically when its window ends.
Gains are what selling the whole position would return now, after swap costs. The call is down at least ${(LOSS_REVIEW ?? 0) * 100}%. Decide whether to close it now and take the loss, or keep holding for a recovery.
The call is sold automatically if it falls to -${(STOP_LOSS ?? 0) * 100}%. If you hold, you are asked again in ${LOSS_REVIEW_EVERY_SECS / 60} minutes, or at once if it falls ${PULLBACK_REVIEW * 100} more points.
A dip alone is not a reason to sell: in this vault's history, several of the biggest winners (+30% to +100%) first dipped 8-15% and recovered. Hold when the coin is pulling back inside an intact uptrend or range: higher lows on the hourly chart still holding, selling volume drying up, buyers stepping in at a level that held before.
Close when the setup has broken: a breakdown below the range or the level the call was bought on, lower highs and lower lows on the hourly chart, heavy volume on the down candles, or a collapse with no buyers. Closing now keeps the loss smaller than riding it to the stop-loss or the end of the window.`;

export class Brain {
  private client: Anthropic;
  constructor(
    apiKey: string,
    private windows: WindowMin[],
  ) {
    this.client = new Anthropic({ apiKey });
  }

  /** `callsLeft`: calls the bot may still make in the rolling 24h, when it has a cap. */
  async decide(cands: Candidate[], open: OpenCall[], callsLeft: number | null = null): Promise<Decision> {
    if (!cands.length) return { action: "pass", reason: "empty shortlist" };
    const Pick = z.object({
      action: z.enum(["trade", "pass"]),
      symbol: z.string().describe("Ticker of the chosen token, exactly as listed. Empty string when passing."),
      window_minutes: z
        .enum(this.windows.map(String) as [string, ...string[]])
        .describe("Holding window for the call. Ignored when passing."),
      reason: z.string().describe("One or two sentences on why."),
    });
    const res = await this.client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high", format: zodOutputFormat(Pick) },
      system: system(this.windows),
      messages: [
        {
          role: "user",
          content: `Time: ${new Date().toISOString()}${callsLeft === null ? "" : `\nCalls left in the last 24h: ${callsLeft} of ${MAX_CALLS_PER_DAY}`}\n\n${describeOpen(open)}\n\nShortlist:\n\n${describe(cands)}`,
        },
      ],
    });
    if (res.stop_reason === "refusal") return { action: "pass", reason: "model declined" };
    const pick = res.parsed_output;
    if (!pick) return { action: "pass", reason: "no parsable answer" };
    if (pick.action === "pass") return { action: "pass", reason: pick.reason };
    const chosen = cands.find((c) => c.token.symbol === pick.symbol);
    if (!chosen) return { action: "pass", reason: `picked ${pick.symbol}, not on the shortlist` };
    const minutes = Number(pick.window_minutes);
    if (!(this.windows as number[]).includes(minutes)) return { action: "pass", reason: `bad window ${pick.window_minutes}` };
    return { action: "trade", mint: chosen.token.mint, symbol: chosen.token.symbol, durationSecs: minutes * 60, reason: pick.reason };
  }

  /** Past the take-profit: close now or keep holding. Throws on an API error; the caller closes then. */
  async reviewHold(r: HoldReview): Promise<{ action: "close" | "hold"; reason: string }> {
    const v = await this.review(REVIEW_SYSTEM, `${r.symbol}: up ${(r.pnl * 100).toFixed(2)}% now, peak ${(r.peakPnl * 100).toFixed(2)}%, ${Math.round(r.minutesLeft)} minutes left in the window.`, r.charts);
    return v ?? { action: "close", reason: "no usable answer, locking the gain" };
  }

  /** A losing call: cut it now or keep holding. Throws on an API error; the caller holds then. */
  async reviewLoss(r: HoldReview): Promise<{ action: "close" | "hold"; reason: string }> {
    const v = await this.review(LOSS_SYSTEM, `${r.symbol}: down ${(-r.pnl * 100).toFixed(2)}% now, peak ${(r.peakPnl * 100).toFixed(2)}%, ${Math.round(r.minutesLeft)} minutes left in the window.`, r.charts);
    return v ?? { action: "hold", reason: "no usable answer, leaving it to the stop-loss" };
  }

  private async review(system: string, line: string, charts: Chart[]): Promise<{ action: "close" | "hold"; reason: string } | null> {
    const Verdict = z.object({
      action: z.enum(["close", "hold"]),
      reason: z.string().describe("One or two sentences on why."),
    });
    const res = await this.client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: zodOutputFormat(Verdict) },
      system,
      messages: [{ role: "user", content: [`Time: ${new Date().toISOString()}`, line, ...chartLines(charts, "")].join("\n") }],
    });
    const v = res.parsed_output;
    return res.stop_reason === "refusal" || !v ? null : v;
  }
}
