// Claiming a call's bond back. Ride v2 doesn't return the bond by itself: once a bet is settled the caller
// claims its share (WithdrawPayoff, permissionless; the tokens can only go to the caller's own account).
// realms_api's crank claims only what the fund is owed: at once when the caller gets nothing back, a week
// later when the caller gets part. A win's bond (all of it the caller's) waits for the caller.

import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { type Connection, type Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import {
  type BetAccount,
  type ReceiptAccount,
  FEE_TAKER,
  decodeBet,
  decodeReceipt,
  decodeSowellianConfig,
  getBetAddress,
  getReceiptAddress,
  getSowellianConfigAddress,
  withdrawPayoffInstruction,
} from "@realms-today/sowell-governance";
import { FUND, PROGRAMS } from "./config";

const PROGRAM = new PublicKey(PROGRAMS.sowellGov);
/** sowell-gov V2_RIDE_LOSS_CUT_BPS: Ride's share of what is left of the bond after a loss. */
const RIDE_LOSS_CUT_BPS = 1_000n;

/** sowell-gov split_v2_bond: bond tokens to (caller, fund treasury, Ride). */
export function splitV2Bond(bond: bigint, pnlUsdc: bigint, num: bigint, den: bigint) {
  if (num <= 0n || den <= 0n) throw new Error("bond price not set");
  if (pnlUsdc >= 0n) return { caller: bond, treasury: 0n, ride: 0n };
  const lossTokens = (-pnlUsdc * den + num - 1n) / num;
  if (lossTokens >= bond) return { caller: 0n, treasury: bond, ride: 0n };
  const rest = bond - lossTokens;
  const ride = (rest * RIDE_LOSS_CUT_BPS) / 10_000n;
  return { caller: rest - ride, treasury: lossTokens, ride };
}

export type BondState =
  /** Nothing left for the bot to do: claimed already, a v1 bet (the crank pays those), or nothing owed. */
  | { state: "settled"; why: string }
  /** The bet isn't settled yet. */
  | { state: "wait" }
  /** Claim now: `tokens` (atoms) come back; `cancelled` bets refund the whole bond. */
  | { state: "claim"; tokens: bigint; cancelled: boolean };

/** What to do about the bot's bond on one bet. `bet` / `receipt` are null when the account is gone (closed). */
export function bondState(bet: BetAccount | null, receipt: ReceiptAccount | null): BondState {
  if (!bet) return { state: "settled", why: "bet closed" };
  if (!receipt) return { state: "settled", why: "receipt closed" };
  if (receipt.isWithdrawn) return { state: "settled", why: "already claimed" };
  if (bet.version !== 1) return { state: "settled", why: "v1 bet (the crank pays it)" };
  if (bet.cancelled) return { state: "claim", tokens: receipt.amount, cancelled: true };
  if (!bet.pnlSet || bet.bondPriceDen === 0n) return { state: "wait" };
  const { caller } = splitV2Bond(receipt.amount, bet.pnlUsdc, bet.bondPriceNum, bet.bondPriceDen);
  if (caller === 0n) return { state: "settled", why: "the loss took the whole bond" };
  return { state: "claim", tokens: caller, cancelled: false };
}

/** The caller's own P&L on a settled call with a USDC bond, in USD: on a profit, `share` of the trade's profit
 *  (paid to the caller's wallet at the sale); on a loss, the part of the bond that doesn't come back. */
export function callerPnlUsd(pnlUsdc: bigint, bondAtoms: bigint, share: number): number {
  if (pnlUsdc >= 0n) return (Number(pnlUsdc) / 1e6) * share;
  const { caller } = splitV2Bond(bondAtoms, pnlUsdc, 1n, 1n);
  return -Number(bondAtoms - caller) / 1e6;
}

export type BetResult =
  /** Settled: the trade's P&L (USDC atoms) and the bond put up (atoms of the bond coin). */
  | { state: "settled"; pnlUsdc: bigint; bondAtoms: bigint }
  /** Cancelled: nothing was traded; the whole bond is refunded. */
  | { state: "cancelled"; bondAtoms: bigint }
  | { state: "pending" }
  /** The bet or the bond receipt account is gone. */
  | { state: "gone" };

/** Reads the bot's bond on `proposalPk` and claims it if anything is owed. */
export class Bonds {
  private treasuryWallet: PublicKey | null = null;
  private tokenProgram: PublicKey | null = null;

  constructor(private connection: Connection) {}

  async check(proposalPk: string): Promise<BondState> {
    const { bet, receipt } = this.addresses(new PublicKey(proposalPk));
    const [b, r] = await this.connection.getMultipleAccountsInfo([bet, receipt]);
    return bondState(b ? decodeBet(b.data) : null, r ? decodeReceipt(r.data) : null);
  }

  /** The bet's result as the chain records it: the bot's own source for its P&L. */
  async result(proposalPk: string): Promise<BetResult> {
    const { bet, receipt } = this.addresses(new PublicKey(proposalPk));
    const [b, r] = await this.connection.getMultipleAccountsInfo([bet, receipt]);
    if (!b || !r) return { state: "gone" };
    const bt = decodeBet(b.data);
    const bondAtoms = decodeReceipt(r.data).amount;
    if (bt.cancelled) return { state: "cancelled", bondAtoms };
    if (!bt.pnlSet) return { state: "pending" };
    return { state: "settled", pnlUsdc: bt.pnlUsdc, bondAtoms };
  }

  /** Sends WithdrawPayoff for the bot's bond receipt, signed and paid by the bot. Returns the signature. */
  async claim(kp: Keypair, proposalPk: string, cancelled: boolean): Promise<string> {
    const tx = new Transaction().add(await this.claimIx(proposalPk, kp.publicKey, cancelled));
    tx.feePayer = kp.publicKey;
    tx.recentBlockhash = (await this.connection.getLatestBlockhash("confirmed")).blockhash;
    tx.sign(kp);
    const sig = await this.connection.sendRawTransaction(tx.serialize(), { maxRetries: 3 }); // preflight on: a refusal throws here
    const res = await this.connection.confirmTransaction(sig, "confirmed");
    if (res.value.err) throw new Error(`WithdrawPayoff failed: ${JSON.stringify(res.value.err)}`);
    return sig;
  }

  /** WithdrawPayoff for the bond receipt of the bet on `proposalPk`, paying `owner` (the bet's creator). */
  async claimIx(proposalPk: string, owner: PublicKey, cancelled: boolean): Promise<TransactionInstruction> {
    const proposal = new PublicKey(proposalPk);
    const { bet, receipt } = this.addresses(proposal);
    const mint = new PublicKey(FUND.bondMint);
    const tokenProgram = await this.mintProgram(mint);
    const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
    return withdrawPayoffInstruction({
      programId: PROGRAM,
      realm: new PublicKey(FUND.realm),
      governance: new PublicKey(FUND.governance),
      proposal,
      parent: bet,
      parentVault: ata(bet),
      receipt,
      destinationTokenAccount: ata(owner),
      communityMint: mint,
      splTokenProgram: tokenProgram,
      // A settled v2 bet also pays the fund's and Ride's shares in the same instruction.
      ...(cancelled ? {} : { treasuryTokenAccount: ata(await this.treasury()), rideTokenAccount: ata(FEE_TAKER) }),
    });
  }

  private addresses(proposal: PublicKey) {
    const bet = getBetAddress(PROGRAM, proposal);
    return { bet, receipt: getReceiptAddress(PROGRAM, bet, bet) }; // the creator's bond receipt: ["receipt", bet, bet]
  }

  /** The fund's treasury wallet (it receives the fund's share of a losing bond). */
  private async treasury(): Promise<PublicKey> {
    if (this.treasuryWallet) return this.treasuryWallet;
    const info = await this.connection.getAccountInfo(getSowellianConfigAddress(PROGRAM, new PublicKey(FUND.realm)));
    if (!info) throw new Error("sowellian config missing");
    this.treasuryWallet = decodeSowellianConfig(info.data).treasuryWallet;
    return this.treasuryWallet;
  }

  private async mintProgram(mint: PublicKey): Promise<PublicKey> {
    if (this.tokenProgram) return this.tokenProgram;
    const info = await this.connection.getAccountInfo(mint);
    if (!info) throw new Error("bond mint missing");
    this.tokenProgram = info.owner;
    return this.tokenProgram;
  }
}
