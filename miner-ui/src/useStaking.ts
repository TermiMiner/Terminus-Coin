import { useEffect, useMemo, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, Idl } from "@coral-xyz/anchor";
import { AccountLayout, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../idl/terminuscoin.json";
import { MINT_PDA, PROGRAM_ID } from "./useChainState";
import type { PollOptions } from "./polling";

export const [STAKE_VAULT_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("stake_vault")],
  PROGRAM_ID
);

export function deriveUserStakePDA(authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("user_stake"), authority.toBuffer()],
    PROGRAM_ID
  )[0];
}

const YIELD_PRECISION = 1_000_000_000_000n; // 1e12 from the program

export interface StakingState {
  walletBalance: bigint;        // user's TERM in their ATA, raw units
  staked: bigint;               // user's stake_account.amount
  pendingYield: bigint;         // computed: storedPending + accrued from rpts
  poolTotalStaked: bigint;
  poolTreasury: bigint;
  poolRpts: bigint;             // reward_per_token_stored (u128 → bigint)
  hasStakeAccount: boolean;     // whether user_stake_account exists
  loading: boolean;
}

/** The stake pool's figures, which useChainState reads with the program state. */
export interface StakePoolView {
  totalStaked: bigint;
  treasury: bigint;
  rpts: bigint;
}

/** What this hook reads for the wallet itself. */
interface UserStake {
  walletBalance: bigint;
  staked: bigint;
  storedPending: bigint;
  rewardDebt: bigint;
  hasStakeAccount: boolean;
}

const noUser: UserStake = { walletBalance: 0n, staked: 0n, storedPending: 0n, rewardDebt: 0n, hasStakeAccount: false };

/**
 * The wallet's TERM balance and staking position: one request for its token
 * account and stake account together, every `intervalMs` (polling.ts). The
 * pool's figures come from useChainState rather than a second read here.
 */
export function useStaking(
  connection: Connection | null,
  walletPubkey: PublicKey | null,
  pool: StakePoolView | null,
  { intervalMs, refreshKey }: PollOptions,
): StakingState {
  const [user, setUser] = useState<UserStake>(noUser);
  const [loading, setLoading] = useState(true);
  const wallet = walletPubkey?.toBase58() ?? null;

  // A different wallet starts over, so nothing of the last one's shows.
  useEffect(() => { setUser(noUser); setLoading(true); }, [connection, wallet]);

  useEffect(() => {
    if (!connection || !walletPubkey || intervalMs === null) return;

    const dummyWallet = {
      publicKey: PublicKey.default,
      signTransaction: async (t: unknown) => t,
      signAllTransactions: async (t: unknown[]) => t,
    };
    const provider = new AnchorProvider(connection, dummyWallet as anchor.Wallet, { commitment: "confirmed" });
    const program = new Program(idl as Idl, provider);

    const userAta = getAssociatedTokenAddressSync(MINT_PDA, walletPubkey);
    const userStakePDA = deriveUserStakePDA(walletPubkey);

    let cancelled = false;

    async function poll() {
      if (cancelled) return;
      try {
        // The token account may not exist yet (balance 0), nor the stake
        // account (a first-time staker).
        const [ataInfo, stakeInfo] = await connection!.getMultipleAccountsInfo([userAta, userStakePDA], "confirmed");
        if (cancelled) return;
        const walletBalance = ataInfo ? BigInt(AccountLayout.decode(ataInfo.data).amount.toString()) : 0n;
        let next: UserStake = { ...noUser, walletBalance };
        if (stakeInfo) {
          const us: any = program.coder.accounts.decode("userStakeAccount", stakeInfo.data);
          next = {
            walletBalance,
            staked: BigInt(us.amount.toString()),
            storedPending: BigInt(us.pendingYield.toString()),
            rewardDebt: BigInt(us.rewardDebt.toString()),
            hasStakeAccount: true,
          };
        }
        setUser(next);
      } catch {
        // Keep what was shown; the next poll tries again.
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    poll();
    const id = setInterval(poll, intervalMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [connection, wallet, intervalMs, refreshKey]);

  const totalStaked = pool?.totalStaked ?? 0n;
  const treasury = pool?.treasury ?? 0n;
  const rpts = pool?.rpts ?? 0n;
  return useMemo(() => {
    if (!walletPubkey) {
      return {
        walletBalance: 0n, staked: 0n, pendingYield: 0n,
        poolTotalStaked: 0n, poolTreasury: 0n, poolRpts: 0n,
        hasStakeAccount: false, loading: true,
      };
    }
    // Live pending yield, by the program's own formula:
    //   accrued = (poolRpts - userRewardDebt) * staked / YIELD_PRECISION
    //   total   = storedPending + accrued
    let accrued = 0n;
    if (user.staked > 0n && rpts >= user.rewardDebt) {
      accrued = (rpts - user.rewardDebt) * user.staked / YIELD_PRECISION;
    }
    return {
      walletBalance: user.walletBalance,
      staked: user.staked,
      pendingYield: user.storedPending + accrued,
      poolTotalStaked: totalStaked,
      poolTreasury: treasury,
      poolRpts: rpts,
      hasStakeAccount: user.hasStakeAccount,
      loading,
    };
  }, [walletPubkey, user, loading, totalStaked, treasury, rpts]);
}
