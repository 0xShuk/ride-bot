# Ride Bot: autonomous trading on fomcvault (experiment)

> **2026-11-27:** ride-api retired fomcvault for new calls (2026-11-25), so the worker runs Ridor only
> (`FUNDS=ridor`). The fomcvault sections below are kept as the record of what ran there.

A bot that makes Up calls on the Ride fund **fomcvault** on its own, through ride-api's public call API
(see `PORTFI_INTEGRATION.md`). Built to run as an experiment; performance is secondary.

## Fund

| | |
|---|---|
| Fund key | `fomcvault` (https://www.ride.markets/funds/fomcvault) |
| Fund address (realm) | `JBkfmLArRp164zFX5w2sMKyzM7gX1g4XomEgLqLVXTyR` |
| Bond coin | FOMC `5xD4rmd4Vsw3j35qnC8yQmPbxJ9HSbeiF9VTqoqride` |
| Bond | 500,000 FOMC per call |
| Position cap | 25% of the treasury's USDC (ride-api clamps) |
| Allowed tokens | $100K+ liquidity (enforced by ride-api) |
| Early-close minimum | 4% (`minEarlyProfitBps` 400) |

### Fund limits (shared with human callers)

| Limit | Value |
|---|---|
| Open calls on one coin | 3 |
| Calls on one coin per day | 6 |
| Calls on the whole fund per day | 32 |
| Calls on the whole fund per hour | 7 |
| Blue chips (SOL, cbBTC, WETH, LSTs) | 8 open, 8 per day per coin |

## AlphaSzn v2 (`FUND_KEY=alphaszn`, from 2026-12-11)

Owner 2026-12-11: Ridor's strategy lost its whole treasury; a fresh start on AlphaSzn v2. Ridor stays in `FUNDS` with
its kill switch on, only so its last bonds are still claimed.

| | |
|---|---|
| Fund key | `alphasznv2`, realm `9EdeFQbmGoWDU99L7WaTymJSJ8Zyokad1g8fn79YmcVh`, governance `BmwJ3Pu7ZYKPj8ZfJwQVzkEzvMXtDkyUMjTQEzWY3SnL` |
| Bond | $10 USDC, fixed |
| Trade | up to $300 a call (the fund's absolute spending limit); treasury ~$732 on 2026-12-11 |
| Caller payout | 90% of profit less Ride's 10% fee = 81% (matches 9 settled alphasznv2 payouts). On a loss the bond covers the fund first: past about -3.3% on $300 the whole $10 is gone, and never more |
| Fund limits | 10 calls an hour per wallet, 8 open and 9 a day per coin, 36 a day on the fund (shared) |

**Own P&L, in USDC.** Each settled call's result is read from its bet on chain (`pnlUsdc`), and the bot's share is
worked out with the fund's rule (`callerPnlUsd`): 81% of a profit, or the part of the bond not returned on a loss.
The SOL each opening spends is valued in USD and subtracted. Columns `caller_pnl_usd`, `sol_cost_usd`; every settle
message and the daily summary show the running total, and the summary also shows the wallet's USDC as a cross-check
(wallet started at $301.04 USDC on 2026-12-11).

**Hard stop: $200 (owner).** No new call once settled P&L minus (calls not yet settled + the next one) × ($10 bond
+ $3 network allowance) would reach -$200. Counting every open call as already lost means the stop can't be overshot.

**Strategy, from a replay of 3,298 Ride calls (all vaults, to 2026-12-01, 15-minute paths), with this fund's payout,
$300 trades and 2% costs** (scripts in the session scratchpad; data in `credit-rating/data`):
- **Coins:** daily volatility (std of hourly log returns over 24h × √24) at least 14.5%. By quartile: under 6.3% lost
  $5.4 a call whatever the exit, 6.3-14.5% about even, 14.5-33% +$8, 33%+ +$20. Jupiter-verified, $100K+ liquidity,
  $250K+ 24h volume, round trip ≤ 3%, no 5-minute jump over 4%. The shortlist ranks by how much a coin is moving
  either way (`targetScore`): among volatile coins, those 40%+ under their 7-day high reached +20% in 60% of calls,
  and coins down 20%+ or up 50%+ on the day beat steady climbers (0-50% on the day did worst). Claude sees each
  coin's daily volatility and distance from its 7-day high, and is told this.
- **Exit:** close outright at +20% by the sell quote, no Claude review. On the 1,637 high-vol calls: +$12.3 a call
  (trimmed of the top 1%), against +$10.4 trailing from 20% keeping 75%, +$8.4 holding to the end, +$8.8 closing at
  +10%. Still +$11 at 3% costs.
- **Stop:** -40% after two checks (owner 2026-12-11; was -30% the same day). For the bot's P&L this changes nothing (the bond is gone from -3.3%); it
  limits the fund's loss.
- **Rotation (owner 2026-12-15):** from 12h after the swap, a call at or under -10% closes (two checks), so the next
  round can fill the slot. Replay, 2 slots each refilled with an average call: $25.6 a slot-day against $18.3 holding
  every call to the end (each half of the data ~$25.7; 6h/-10% $23.4, 12h/-5% $24.2, 12h/-15% $23.5, 24h/-10% $23.1).
  It loses $4-9 a call on the calls it closes (1 in 8 at 12h/-10% would still have reached +20%), and wins it back in
  time. It assumes a fresh call is as good as an average one; it doesn't compare the open coin with a candidate.
  Rejected: selling a call that ran to +8-15% and fell back at its next bounce to +3-8% (-$2-6 a call: most went on to
  +20%); lowering the target over time (+20% to 10%/5% after 24-48h: within ±$0.3 a call of the fixed target).
- **Window:** 3 days, fixed in the profile (`windowsMin`, ignores `WINDOWS_MINUTES`). The first deploy (2026-12-11) read
  the shared `WINDOWS_MINUTES` because `ALPHASZN_WINDOWS_MINUTES` was never set on Render, and opened 6-hour calls.
  Replay of 449 high-vol calls that lasted 3+ days: +$10.9 a call at 72h, +$10.3 at 48h, +$8.3 at 24h (shorter:
  +$4 at 12h).
- **Size:** the most the fund allows, at least $200 (EV a call: $10.5 at $250, $7 at $200, $3.5 at $150).
- **Pace:** at most 2 of the bot's calls open and 6 a day (rotation makes ~4.2 a day in the replay; was 4 before it).
- **What the replay can't show:** these were other callers' picks, not the bot's (the bot's own 217 past calls did
  worse: +$1.4 a call on high-vol coins, mostly 1-6h windows); 15-minute paths miss wicks; it covers one memecoin
  regime. Expect a 40-50% win rate with long losing streaks: twenty $10 losses in a row hit the stop.

## Second fund: Ridor (`FUND_KEY=ridor`)

Same code, one process per fund (`FUND_KEY`, default `fomcvault`; settings in `src/config.ts` `PROFILES`).
The one Render worker runs every fund in `FUNDS` (`scripts/start-all.mjs`); `RIDOR_WINDOWS_MINUTES`, `RIDOR_DRY_RUN` and `RIDOR_KILL_SWITCH` override the shared values for Ridor.
Rows in `ridebot.calls` / `ridebot.decisions` carry their `fund`; Telegram messages start with the fund's symbol.

| | |
|---|---|
| Fund key | `ridor` (https://www.ride.markets/funds/ridor) |
| Fund address (realm) | `9ZVrbuGqK9CydsW7cdqQXGPejyLqjmzveM9x9LXCV3By`, governance `ENQeWdjREgaHMgRDVXukrQ1dxFm8nDepPrY3cjgRc1wG` |
| Bond | 2.5M RDR (`12nord6GuoXXzjuCanmu6RGDgd4LatVbzPBQep5rride`) per call |
| Position cap | 20% of the treasury's USDC |
| Caller share | 40% of profit |
| Fund limits | 16 calls a day; 2 open and 6 a day per coin; windows up to 3 days |
| Bets | Ride v2: a call can close early at any gain or loss, from 60 s after it opens (ride-api `close_restricted` before that; the bot retries). On a loss the fund takes RDR worth the loss, up to the whole bond; Ride takes 10% of the rest; the caller gets the remainder back. |

High risk, chasing big moves (owner 2026-11-08, renewed 2026-11-27):
- **Windows:** 1 day only (`RIDOR_WINDOWS_MINUTES=1440`). 2-day calls won 1 of 8 (-$118); 1-day calls were near even (-$11 over 21).
- **Run of 2026-11-27..30 (what went wrong):** 12 calls, 4 wins, -$81, about 6 bonds lost. Two causes, found by replaying all 41 Ridor calls on 5-minute candles (2026-12-02): (1) the 2.5% hourly-range floor let in calm coins (8 of the 12 calls were under 8%; under 8% the 41 calls won 3 of 23, -8.1% a call; 8% and up won 9 of 18, +6.6% a call); (2) an untested +3% profit lock after a +10% peak closed volatile winners at about breakeven (3 of 18 high-range winners kept, vs 8 of 18 with the lock below). Closing these coins also cost 3-4% below the market price at the close.
- **Bonds (2026-12-02):** Ride v2 doesn't return a bond by itself. Every 5 minutes the bot checks its finished calls of the last 30 days (`src/bond.ts`) and, once a bet's P&L and bond price are recorded (or it is cancelled), sends WithdrawPayoff for whatever is owed to it: the whole bond after a win or a cancel, the rest after a loss smaller than the bond (the fund takes RDR worth the loss, Ride 10% of the rest). realms_api's crank only claims what the fund is owed (at once when the caller gets nothing, a week later when the caller gets part), so a winner's bond otherwise waits. Checked by simulating against a live unclaimed Ridor bond: the payoff matched the bot's own split to the atom. Calls are $95+ (owner 2026-12-02), so a loss past about -8% still takes the whole bond.
- **Prompt (2026-12-02):** the line "Volatile coins often dip 8-15% before a big run, so pick setups that can survive a dip" was read by Claude as "pick calm coins" (CATE, AVA: "a tight hourly range, so it can survive a dip"). It now says volatility is what makes a 20% move possible, not to favour calmer coins.
- **Other callers on Ridor (2026-11-26..12-02):** 11 settled rides, 7 wins, fund -$78: the two most volatile coins (WLFI 102%/h, INFINITE 29%/h) lost 74% and 35% with no stop. No hourly-range ceiling yet (none of the bot's 41 calls was over 22%/h); the -15% stop caps those for the fund. Ff9hc made no Ridor calls in that week.
- **Coins (2026-12-02):** average hourly range at least 8% (`minHourlyRange`). No coin ride-api would refuse for a transfer fee (owner 2026-12-02): a Token-2022 fee above 0%, or a 0% fee whose authority is still live (`Chain.hasTransferFee`, same rule as ride-api's `check_transferFeeZero`; an unreadable mint is skipped too). SI (`DEW9dSN…`, 1% fee) is also on the skip list; its 2026-11-27 call failed to build. Claude also sees each coin's hourly volume over the last 6h vs the 18h before (information only: 8 of 9 high-range winners had it at 1.4x+, but that is 9 calls).
- **Pace:** at most 2 calls per rolling 24h (owner 2026-12-02: 4 bonds left; was 8 from 2026-11-27, 5 before). Claude is told to call the best candidate most rounds (aiming for 20%+) and pass only when every candidate is clearly broken. No explicit upside bar: on Nov 7-9 a "clear setups only" prompt passed 95% of rounds, and 8 of the 29 calls made without a bar reached +20% within a day.
- **Size:** 20% of the treasury (a hair under), at least $100 a call (owner 2026-11-27; about $516 in the treasury). The caller's loss stops at one bond (~$7.70 at $3.09/M RDR) while 40% of a win grows with size: with Ridor's average winner (+26%), break-even takes a 46% win rate at $87 a call, 33% at $150.
- **Tokens:** Jupiter-verified, $50K+ liquidity, $250K+ 24h volume, round trip ≤ 3%, no 5-minute jump over 4%. Ranked by strong 6h/24h momentum (`swingScore`). Claude sees 1h and 4h candles.
- **Early close:** Claude reviews at +20%, then every 15 minutes while holding, or at once if the gain falls 5 points below its high since the last hold. Floor 12%, trailing from a 25% peak (keeps 60% of the peak gain), each after two checks in a row.
- **Losses:** a call at -15% by the sell quote closes after two checks in a row (owner 2026-11-27). Replaying the 29 earlier Ridor calls: a -6% stop would have cut 3 of the 8 runners that reached +20% (DOPE, Leonida, LMAO! dipped 8-15% first); -15% kept all 8. The -8% Claude loss review (2026-11-27..12-02) is off: it cut JOB at -8.3% just before a +30% run, and on 8%+ coins -8% is under one hourly candle (`lossReview: null`; the code stays for other profiles).
- **Profit lock (2026-12-02):** a call whose peak reached +15% closes if it falls back to +5% (before the +20% review too). Was +10% / +3%, which kept 3 of the 18 high-range winners in the replay; +15% / +5% kept 8 (+2.8% a call after 3% costs, vs +1.2% with no lock).

## Decisions

- **Brain:** rules shortlist, Claude Sonnet 5.5 picks.
- **Direction:** Up only (`POST /api/build-trade`).
- **Tokens:** the top 200 by 24h volume plus the top 100 1h gainers (Birdeye), Jupiter-verified, $100K+ liquidity, $150K+ 24h volume. Coins that moved under 2% on 1h, 6h and 24h alike (tokenized stocks, pegged tokens) are skipped. Also skipped: a coin the bot already has an open call on (calls on one coin win or lose together), a tokenized stock or other real-world asset (Jupiter tags `stocks` / `rwa`), and a coin whose average hourly candle range over the last 24h is under 4% (2.5% on Ridor): in 72h of rides, coins under 4% gave 6 rides of 5%+ out of 56, and the payouts came from 8%+ coins. fomcvault ranks coins by how much they are moving, tilted toward up, and Claude is told calls are expected most rounds, passing only when every candidate is clearly broken. The shortlist takes the best of each size tier in turn (large caps $5M+ liquidity, mid $1M-5M, small under $1M), and Claude sees the open calls and is told to spread risk across coins, narratives and sizes.
- **Pace:** at most 10 calls per rolling 24h (owner 2026-11-12, after a run of losses), each at least $100; Claude sees how many are left and is told to call only clear up setups (higher lows, volume on up candles, breakout or bounce) and pass otherwise. Coins down 10%+ on the 6h and down on the 24h are skipped.
- **Size:** 25% of the free USDC per call (a hair under, 24.25%); a round is skipped while that is under $100 (about $413 free). Earlier, from $1,200 up, it used equal slots for maximum deployment: the free USDC divided by the 6 slots minus the bot's calls still holding USDC, never more than the fund's 25% of the free USDC (`slots` and `sizeShare` in `src/config.ts`). With nothing open on $1,200 that is $200; once all 6 slots are taken, further calls get the 25% cap of what is left. No call under $100 (owner 2026-11-11): the round is skipped until returning capital makes the call at least $100 (about $413 free), so small calls don't use up the daily limit.
- **Duration:** 1, 4 or 6 hours, picked per call (`WINDOWS_MINUTES`; 4h/6h once fomcvault accepts them).
- **Entry filters:** skip a token up more than 3% in the last 5 minutes, and one whose buy + sell-back costs more than 2.5% at the call's size (Jupiter quote + 0.15% allowance).
- **Early close:** checked every 30 s. Gains are measured by Jupiter's quote for selling the whole position, since the chain checks what the sale returns (≥ 4%). At +5%, Claude decides: close now or hold for more. While holding, it is asked again every 5 minutes, or at once if the gain falls 1.5 points below its high since Claude last said hold, and the call closes without asking if the gain stays at 4.4% or below for two checks in a row. Once the peak reaches 6%, it trails: it closes under 60% of the peak gain (or two typical 1-minute swings under the peak, whichever is lower), never under 4.4%, again after two checks. A failed review closes.
- **Safety:** kill switch only.
- **Disclosure:** none; calls look like any other caller's. Claude's reasons stay in the bot's own records.
- **Alerts:** Telegram.
- **Data:** Birdeye (candles, volume, liquidity) + Jupiter (live prices, verified list).
- **Wallet:** dedicated hot wallet with 200M FOMC (400 bonds) and ~0.1 SOL.

## Loop

**Every 15 minutes**
1. Kill switch on → no new calls (open calls still run to their end).
2. Room left under the limits? (own records + `GET /api/funds/limits`). If not, skip.
3. Rules rank liquid tokens by an established 1h/6h/24h trend, drop fresh 5m jumps and costly round trips, keep ~5.
4. Claude Sonnet 5.5 picks one token and a window (from `WINDOWS_MINUTES`), or passes, with a short reason.
5. `POST /api/build-trade` (fund `fomcvault`, 25% of live USDC treasury, unique `Idempotency-Key`),
   sign, send in order. On failure, rebuild with the same key; on `intent_expired` /
   `resetIdempotency`, drop it.

**Every ~30 seconds, per open call**
- Mark to market with Jupiter prices vs entry; from +5% (or while holding), price the gain with a Jupiter sell quote. Up ≥ 5% → Claude: close or hold (`src/exit.ts`). Close → `POST /api/close-call` (signed by the bot wallet). Before each Claude review, a close already queued (`GET /api/close-call/status`) or already done (bet outcome on chain), e.g. from the website, stops the watching; so does a `not_closable` refusal. The call then just waits for its result.
- Otherwise it resolves at window end; record the result from `GET /api/call-realized/:proposalPk`.

## Running

- Render **Background Worker** (Node + TypeScript), repo `ride-bot`.
- Render **Postgres** (paid tier): decisions, calls, idempotency keys, entries, closes, results, P&L.
- Telegram: call opened, early close, result, errors, daily P&L summary.

### Secrets (Render env vars)

| Name | What |
|---|---|
| `BOT_KEYPAIR` | bot wallet secret key |
| `ANTHROPIC_API_KEY` | Claude API |
| `BIRDEYE_API_KEY` | Birdeye |
| `JUPITER_API_KEY` | Jupiter |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | alerts |
| `RPC_URL` | Solana mainnet RPC |
| `DATABASE_URL` | Render Postgres |
| `RIDE_API_URL` | `https://ride-api.fly.dev` |
| `KILL_SWITCH` | `true` stops new calls |
