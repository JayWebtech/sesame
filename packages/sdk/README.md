# @sesame-wallet/sdk

Connect your dApp to a [Sesame](https://github.com/JayWebtech/sesame) wallet: users approve
once with Google or Apple in their wallet, and your dApp gets a spend-capped session
key on their Stellar smart account. No OAuth setup, seed phrase or wallet extension.

> Testnet only. Not audited.

```bash
npm install @sesame-wallet/sdk
```

```ts
import { completeConnect, connect, loadSesame } from "@sesame-wallet/sdk";

const WALLET = "https://sesame-production-54071bc8.up.railway.app";

// 1. On click: send the user to their wallet to approve a session.
button.onclick = () => connect({ walletUrl: WALLET, appName: "My dApp", validForSecs: 3600 });

// 2. On the page the wallet returns to (by default, the same page):
const sesame = await loadSesame(WALLET);
const session = await completeConnect(sesame); // undefined unless the wallet just sent the user back
if (session) {
  await sesame.transfer(session.account, session.eph, session.ruleId, recipient, 1_0000000n); // 1 XLM
}
```

Full guide: https://sesame-production-54071bc8.up.railway.app/developers
