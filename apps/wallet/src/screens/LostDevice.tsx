import { forgetDevice, useWallet } from "../lib/store.js";
import { navigate } from "../router.js";

export function LostDevice() {
  const w = useWallet();
  const forget = () => {
    if (!confirm("Forget this wallet on this device? Your funds stay on Stellar; you'll need a linked provider to get back in.")) return;
    forgetDevice();
    navigate("/");
  };
  return (
    <div className="stack">
      <h2>Simulate a lost device</h2>
      <p>This makes the browser forget your passkey, sessions and wallet address, as if your phone was lost. The wallet itself stays on Stellar.</p>
      <p>Then choose "Recover my account", sign in with a provider you linked, and watch the waiting period run.</p>
      <p className="note">Your passkey also stays saved in your password manager. The demo only forgets which passkey this wallet uses, so recovery creates a new one.</p>
      <button className="btn danger" onClick={forget} disabled={!w.account}>Forget this device</button>
    </div>
  );
}
