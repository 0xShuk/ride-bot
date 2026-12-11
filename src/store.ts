// The bot's records: Postgres in production, memory for a local dry run.
// Tables live in their own schema (`ridebot`), so the bot can share a database with
// another app (realms_api) without touching its tables or its Prisma migrations.
// Each row carries its fund, so a worker per fund can share the tables.

import pg from "pg";

export type CallStatus = "building" | "open" | "close_requested" | "resolved" | "failed";

export type CallRow = {
  id: number;
  idempotencyKey: string;
  mint: string;
  symbol: string;
  durationSecs: number;
  usdcRequested: number;
  reason: string;
  status: CallStatus;
  proposalPk: string | null;
  intentPk: string | null;
  inputUsd: number | null;
  outputAtoms: string | null;
  outputDecimals: number;
  executedAt: number | null; // unix seconds
  peakPnlPct: number | null;
  /** Last time Claude chose to keep holding past the take-profit (unix seconds); null until then. */
  lastReviewAt: number | null;
  realizedPnlUsd: number | null;
  error: string | null;
  createdAt: number; // unix ms
  /** The bond receipt is settled for the bot: claimed (by the bot, the website or the crank), or nothing
   *  is owed to it. Ride v2 doesn't return a bond by itself: the caller claims it (WithdrawPayoff). */
  bondClaimed: boolean;
  /** The bot's own P&L on the call in USD once settled (USDC-bond funds): its profit share on a win, the bond it
   *  lost on a loss. Network costs are in solCostUsd. */
  callerPnlUsd: number | null;
  /** SOL spent opening the call (fees and rent), valued at the SOL price then, in USD. */
  solCostUsd: number | null;
};

/** The bot's own running P&L on this fund. */
export type Ledger = {
  /** Sum of callerPnlUsd minus every call's solCostUsd. */
  realizedUsd: number;
  settled: number;
  wins: number;
  /** Calls whose result isn't recorded yet (building, open, closing, or resolved without a caller P&L). */
  unsettled: number;
};

export interface Store {
  init(): Promise<void>;
  logDecision(d: { action: string; symbol: string | null; reason: string; shortlist: string[] }): Promise<void>;
  createCall(c: Pick<CallRow, "idempotencyKey" | "mint" | "symbol" | "durationSecs" | "usdcRequested" | "reason" | "outputDecimals">): Promise<CallRow>;
  updateCall(id: number, patch: Partial<CallRow>): Promise<void>;
  /** Calls not yet resolved or failed. */
  activeCalls(): Promise<CallRow[]>;
  /** Resolved calls since `sinceMs`, for the daily summary. */
  resolvedSince(sinceMs: number): Promise<CallRow[]>;
  /** When the last decision was made (unix ms), or null. Survives restarts in Postgres. */
  lastDecisionAt(): Promise<number | null>;
  /** Calls created since `sinceMs` that didn't fail before opening. */
  callsSince(sinceMs: number): Promise<number>;
  /** Finished calls (resolved, or failed after their proposal was made) since `sinceMs` whose bond isn't settled. */
  unclaimedBonds(sinceMs: number): Promise<CallRow[]>;
  ledger(): Promise<Ledger>;
}

export function ledgerOf(calls: CallRow[]): Ledger {
  const opened = calls.filter((c) => !(c.status === "failed" && c.proposalPk === null));
  const settled = opened.filter((c) => c.callerPnlUsd !== null);
  return {
    realizedUsd: settled.reduce((s, c) => s + c.callerPnlUsd!, 0) - opened.reduce((s, c) => s + (c.solCostUsd ?? 0), 0),
    settled: settled.length,
    wins: settled.filter((c) => c.callerPnlUsd! > 0).length,
    unsettled: opened.filter((c) => c.callerPnlUsd === null && c.status !== "failed").length,
  };
}

export class MemoryStore implements Store {
  private calls: CallRow[] = [];
  private lastDecision: number | null = null;
  async init() {}
  async logDecision() {
    this.lastDecision = Date.now();
  }
  async lastDecisionAt() {
    return this.lastDecision;
  }
  async createCall(c: Parameters<Store["createCall"]>[0]) {
    const row: CallRow = {
      ...c,
      id: this.calls.length + 1,
      status: "building",
      proposalPk: null,
      intentPk: null,
      inputUsd: null,
      outputAtoms: null,
      executedAt: null,
      peakPnlPct: null,
      lastReviewAt: null,
      realizedPnlUsd: null,
      error: null,
      createdAt: Date.now(),
      bondClaimed: false,
      callerPnlUsd: null,
      solCostUsd: null,
    };
    this.calls.push(row);
    return row;
  }
  async updateCall(id: number, patch: Partial<CallRow>) {
    Object.assign(this.calls[id - 1], patch);
  }
  async activeCalls() {
    return this.calls.filter((c) => c.status !== "resolved" && c.status !== "failed");
  }
  async resolvedSince(sinceMs: number) {
    return this.calls.filter((c) => c.status === "resolved" && c.createdAt >= sinceMs);
  }
  async callsSince(sinceMs: number) {
    return this.calls.filter((c) => c.createdAt >= sinceMs && !(c.status === "failed" && c.proposalPk === null)).length;
  }
  async unclaimedBonds(sinceMs: number) {
    return this.calls.filter((c) => finished(c) && !c.bondClaimed && c.createdAt >= sinceMs);
  }
  async ledger() {
    return ledgerOf(this.calls);
  }
}

const finished = (c: CallRow) => c.proposalPk !== null && (c.status === "resolved" || c.status === "failed");

const COLS: Record<keyof CallRow, string> = {
  id: "id",
  idempotencyKey: "idempotency_key",
  mint: "mint",
  symbol: "symbol",
  durationSecs: "duration_secs",
  usdcRequested: "usdc_requested",
  reason: "reason",
  status: "status",
  proposalPk: "proposal_pk",
  intentPk: "intent_pk",
  inputUsd: "input_usd",
  outputAtoms: "output_atoms",
  outputDecimals: "output_decimals",
  executedAt: "executed_at",
  peakPnlPct: "peak_pnl_pct",
  lastReviewAt: "last_review_at",
  realizedPnlUsd: "realized_pnl_usd",
  error: "error",
  createdAt: "created_at",
  bondClaimed: "bond_claimed",
  callerPnlUsd: "caller_pnl_usd",
  solCostUsd: "sol_cost_usd",
};

const fromRow = (r: Record<string, unknown>): CallRow => {
  const out = {} as Record<string, unknown>;
  for (const [k, col] of Object.entries(COLS)) out[k] = r[col];
  // pg returns bigint/numeric as strings.
  for (const k of ["id", "durationSecs", "usdcRequested", "outputDecimals", "createdAt"]) out[k] = Number(out[k]);
  for (const k of ["inputUsd", "executedAt", "peakPnlPct", "lastReviewAt", "realizedPnlUsd", "callerPnlUsd", "solCostUsd"]) out[k] = out[k] === null ? null : Number(out[k]);
  return out as CallRow;
};

export class PgStore implements Store {
  private pool: pg.Pool;
  constructor(
    url: string,
    private fund: string,
  ) {
    this.pool = new pg.Pool({ connectionString: url, ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false } });
  }

  async init() {
    await this.pool.query(`
      create schema if not exists ridebot;
      create table if not exists ridebot.decisions (
        id serial primary key,
        at timestamptz not null default now(),
        action text not null,
        symbol text,
        reason text not null,
        shortlist text[] not null
      );
      create table if not exists ridebot.calls (
        id serial primary key,
        idempotency_key text not null unique,
        mint text not null,
        symbol text not null,
        duration_secs int not null,
        usdc_requested numeric not null,
        reason text not null,
        status text not null,
        proposal_pk text,
        intent_pk text,
        input_usd numeric,
        output_atoms text,
        output_decimals int not null,
        executed_at bigint,
        peak_pnl_pct numeric,
        realized_pnl_usd numeric,
        error text,
        created_at bigint not null
      );
      alter table ridebot.calls add column if not exists last_review_at bigint;
      alter table ridebot.calls add column if not exists fund text not null default 'fomcvault';
      alter table ridebot.calls add column if not exists bond_claimed boolean not null default false;
      alter table ridebot.calls add column if not exists caller_pnl_usd numeric;
      alter table ridebot.calls add column if not exists sol_cost_usd numeric;
      alter table ridebot.decisions add column if not exists fund text not null default 'fomcvault';`);
  }

  async logDecision(d: { action: string; symbol: string | null; reason: string; shortlist: string[] }) {
    await this.pool.query("insert into ridebot.decisions (action, symbol, reason, shortlist, fund) values ($1, $2, $3, $4, $5)", [
      d.action,
      d.symbol,
      d.reason,
      d.shortlist,
      this.fund,
    ]);
  }

  async lastDecisionAt() {
    const { rows } = await this.pool.query("select extract(epoch from max(at)) * 1000 as at from ridebot.decisions where fund = $1", [this.fund]);
    return rows[0]?.at == null ? null : Number(rows[0].at);
  }

  async createCall(c: Parameters<Store["createCall"]>[0]) {
    const { rows } = await this.pool.query(
      `insert into ridebot.calls (idempotency_key, mint, symbol, duration_secs, usdc_requested, reason, status, output_decimals, created_at, fund)
       values ($1, $2, $3, $4, $5, $6, 'building', $7, $8, $9) returning *`,
      [c.idempotencyKey, c.mint, c.symbol, c.durationSecs, c.usdcRequested, c.reason, c.outputDecimals, Date.now(), this.fund],
    );
    return fromRow(rows[0]);
  }

  async updateCall(id: number, patch: Partial<CallRow>) {
    const entries = Object.entries(patch) as [keyof CallRow, unknown][];
    if (!entries.length) return;
    const sets = entries.map(([k], i) => `${COLS[k]} = $${i + 2}`).join(", ");
    await this.pool.query(`update ridebot.calls set ${sets} where id = $1`, [id, ...entries.map(([, v]) => v)]);
  }

  async activeCalls() {
    const { rows } = await this.pool.query("select * from ridebot.calls where fund = $1 and status not in ('resolved', 'failed') order by id", [this.fund]);
    return rows.map(fromRow);
  }

  async resolvedSince(sinceMs: number) {
    const { rows } = await this.pool.query("select * from ridebot.calls where fund = $1 and status = 'resolved' and created_at >= $2", [this.fund, sinceMs]);
    return rows.map(fromRow);
  }

  async unclaimedBonds(sinceMs: number) {
    const { rows } = await this.pool.query(
      "select * from ridebot.calls where fund = $1 and proposal_pk is not null and status in ('resolved', 'failed') and not bond_claimed and created_at >= $2 order by id",
      [this.fund, sinceMs],
    );
    return rows.map(fromRow);
  }

  async ledger() {
    const { rows } = await this.pool.query("select * from ridebot.calls where fund = $1", [this.fund]);
    return ledgerOf(rows.map(fromRow));
  }

  async callsSince(sinceMs: number) {
    const { rows } = await this.pool.query(
      "select count(*) as n from ridebot.calls where fund = $1 and created_at >= $2 and not (status = 'failed' and proposal_pk is null)",
      [this.fund, sinceMs],
    );
    return Number(rows[0].n);
  }
}
