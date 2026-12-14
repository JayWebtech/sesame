import type { PendingRecovery, SecurityStatus } from "@sesame-wallet/sdk";
import { useLoad } from "../components/common.js";
import { sesame } from "./client.js";
import { providerByIssuerHash, type ProviderView } from "./config.js";
import { toHex } from "./hex.js";
import { useWallet } from "./store.js";

export interface AccountData {
  status: SecurityStatus;
  balance: bigint;
  pending?: PendingRecovery;
  linked: Array<{ issuerHash: string; provider?: ProviderView; linkedAt: number }>;
}

export async function loadAccount(account: string): Promise<AccountData> {
  const [status, balance, pending] = await Promise.all([sesame.status(account), sesame.balance(account), sesame.pendingRecovery(account)]);
  const linked = status.identities.map(([h, id]) => {
    const issuerHash = toHex(new Uint8Array(h));
    return { issuerHash, provider: providerByIssuerHash(issuerHash), linkedAt: Number(id.linked_at) * 1000 };
  });
  return { status, balance, pending, linked };
}

export function useAccount() {
  const { account } = useWallet();
  return { account, ...useLoad(() => (account ? loadAccount(account) : Promise.resolve(undefined)), [account]) };
}
