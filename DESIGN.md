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
- **Pace:** at most 8 calls per rolling 24h (owner 2026-11-27; was 5), under the fund's 16. Claude is told to call the best candidate most rounds (aiming for 20%+) and pass only when every candidate is clearly broken. No explicit upside bar: on Nov 7-9 a "clear setups only" prompt passed 95% of rounds, and 8 of the 29 calls made without a bar reached +20% within a day.
- **Size:** 20% of the treasury (a hair under), at least $100 a call (owner 2026-11-27; about $516 in the treasury). The caller's loss stops at one bond (~$7.70 at $3.09/M RDR) while 40% of a win grows with size: with Ridor's average winner (+26%), break-even takes a 46% win rate at $87 a call, 33% at $150.
- **Tokens:** Jupiter-verified, $50K+ liquidity, $250K+ 24h volume, round trip ≤ 3%, no 5-minute jump over 4%. Ranked by strong 6h/24h momentum (`swingScore`). Claude sees 1h and 4h candles.
- **Early close:** Claude reviews at +20%, then every 15 minutes while holding, or at once if the gain falls 5 points below its high since the last hold. Floor 12%, trailing from a 25% peak (keeps 60% of the peak gain), each after two checks in a row.
- **Losses (owner 2026-11-27):** a call at -15% by the sell quote closes after two checks in a row. At -8% Claude is asked whether the setup has broken (close) or it is a dip in an intact trend (hold); after a hold, again every hour or at once 5 points lower. A failed loss review holds (the stop is the backstop). Replaying the 29 Ridor calls on 5-minute candles: a -6% stop would have cut 3 of the 8 runners that reached +20% (DOPE, Leonida, LMAO! dipped 8-15% first); -15% kept all 8 and still cut the -17% to -25% losers.
- **Profit lock:** a call whose peak reached +10% closes if it falls back to +3% (before the +20% review too).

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
