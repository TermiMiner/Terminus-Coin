import { useEffect, useState } from "react";

// How often the site reads the chain.
//
// Every open tab used to read it about a hundred times a minute, mining or
// not: program state every 3s, balances every 5s, staking every 5s. On
// 2026-12-01 that used up the site's RPC allowance (the Helius free plan's
// 1M credits a month) and halted mining through the site. Reads now run less
// often, refresh straight after the wallet's own claims and transactions,
// and stop while the tab is hidden unless it is mining. Nothing here is
// needed to mine: the miner reads the program state itself at the start of
// each round and again before it submits.

/** Program state (difficulty, totals, stake pool) while the tab is idle. */
export const CHAIN_POLL_MS = 15_000;
/** Program state while mining, when the miner reads it itself each round. */
export const CHAIN_POLL_MINING_MS = 30_000;
/** The wallet's balances, its staking position and its setup accounts. */
export const WALLET_POLL_MS = 30_000;
/** The relayers' status (each probe costs the relayer an RPC read). */
export const RELAYER_PROBE_MS = 60_000;

/** True while the page is visible; polling pauses in a hidden tab. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/** How a polling hook runs: `intervalMs` null pauses it, and a new `refreshKey` reads again at once. */
export interface PollOptions {
  intervalMs: number | null;
  refreshKey: number;
}
