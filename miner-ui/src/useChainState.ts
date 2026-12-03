import { useEffect, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, Idl } from "@coral-xyz/anchor";
import idl from "../idl/terminuscoin.json";
import type { PollOptions } from "./polling";

const PROGRAM_ID = new PublicKey("FfA5srQxRjZtTpZ1qq2Rivkp6PaRRii3R9712onMJH5Y");

export const [GLOBAL_STATE_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("global_state_final_2026")],
  PROGRAM_ID
);

export const [MINT_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("mint")],
  PROGRAM_ID
);

export const [STAKE_POOL_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("stake_pool")],
  PROGRAM_ID
);

export function deriveBondPDA(authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bond"), authority.toBuffer()],
    PROGRAM_ID
  )[0];
}

/** The wallet's UserState, which its first claim opens (`init_if_needed`). */
export function deriveUserStatePDA(authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("user_state"), authority.toBuffer()],
    PROGRAM_ID
  )[0];
}

export interface ChainState {
  difficulty: bigint;          // u64 from chain — values can exceed 2^53
  launchTime: bigint;          // i64 unix seconds — emission epoch anchor
  totalClaims: number;
  totalMinted: bigint;
  lastHash: number[];
  paused: boolean;
  treasuryBalance: bigint;     // stake pool; 0 until the pool exists
  poolTotalStaked: bigint;     // stake pool
  poolRpts: bigint;            // stake pool reward_per_token_stored (u128)
}

const SUPPLY_CAP = 1_000_000_000_000_000n; // 1 billion × 1e6

export interface ChainStateResult {
  state: ChainState | null;
  loading: boolean;       // true until first poll attempt completes
  initialized: boolean;   // true if program account was found at least once
  rpcError: string | null; // non-null when the last poll couldn't REACH the RPC
                           // (401 / blocked key / wrong origin / 429 / network) —
                           // distinct from a genuinely-missing program account
}

/**
 * The program's state and the stake pool, read together in one request. Runs
 * every `intervalMs` (polling.ts), pauses while it is null, and reads again
 * at once when `refreshKey` changes.
 */
export function useChainState(connection: Connection | null, { intervalMs, refreshKey }: PollOptions): ChainStateResult {
  const [state, setState] = useState<ChainState | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);

  useEffect(() => {
    if (!connection || intervalMs === null) return;

    const dummyWallet = {
      publicKey: PublicKey.default,
      signTransaction: async (tx: unknown) => tx,
      signAllTransactions: async (txs: unknown[]) => txs,
    };

    const provider = new AnchorProvider(connection, dummyWallet as anchor.Wallet, {
      commitment: "confirmed",
    });
    const program = new Program(idl as Idl, provider);

    let cancelled = false;

    async function poll() {
      if (cancelled) return;
      try {
        const [gsInfo, poolInfo] = await connection!.getMultipleAccountsInfo(
          [GLOBAL_STATE_PDA, STAKE_POOL_PDA], "confirmed");
        if (cancelled) return;
        // A missing program account is not an RPC problem: it reads as NOT
        // INITIALIZED, while a failed request (401 / blocked key / wrong origin
        // / 429 / network) reads as RPC UNREACHABLE below. The two used to look
        // the same, which masked the 2026-06-15 domain-lock outage.
        if (!gsInfo) { setRpcError(null); return; }
        const gs = program.coder.accounts.decode("globalState", gsInfo.data);
        let pool: any = null;
        if (poolInfo) {
          try { pool = program.coder.accounts.decode("stakePool", poolInfo.data); }
          catch { /* not a stake pool yet */ }
        }
        setState({
          difficulty: BigInt(gs.difficulty.toString()),
          launchTime: BigInt(gs.launchTime.toString()),
          totalClaims: Number(gs.totalClaims),
          totalMinted: BigInt(gs.totalMinted.toString()),
          lastHash: gs.lastHash as number[],
          paused: gs.paused as boolean,
          treasuryBalance: pool ? BigInt(pool.treasuryBalance.toString()) : 0n,
          poolTotalStaked: pool ? BigInt(pool.totalStaked.toString()) : 0n,
          poolRpts: pool ? BigInt(pool.rewardPerTokenStored.toString()) : 0n,
        });
        setInitialized(true);
        setRpcError(null);
      } catch {
        if (!cancelled) {
          setRpcError("Can't reach the RPC — check your connection or the RPC key's allowed-domains / cluster.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    poll();
    const id = setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [connection, intervalMs, refreshKey]);

  return { state, loading, initialized, rpcError };
}

export { SUPPLY_CAP, PROGRAM_ID };
