import { useEffect } from "react";
import { Link } from "./components/ui.js";
import { deployments, isDemoMode } from "./lib/config.js";
import { prover } from "./lib/client.js";
import { setState, useWallet } from "./lib/store.js";
import { usePath, navigate } from "./router.js";
import { Callback } from "./screens/Callback.js";
import { DebugDrawer } from "./screens/Debug.js";
import { Home } from "./screens/Home.js";
import { LostDevice } from "./screens/LostDevice.js";
import { Protect } from "./screens/Protect.js";
import { Providers } from "./screens/Providers.js";
import { Recovery } from "./screens/Recovery.js";
import { Rotation } from "./screens/Rotation.js";
import { Sessions } from "./screens/Sessions.js";
import { Welcome } from "./screens/Welcome.js";

const TABS: Array<[string, string]> = [["/", "Home"], ["/protect", "Protect"], ["/providers", "Providers"], ["/sessions", "Sessions"], ["/recovery", "Recovery"]];

export function App() {
  const path = usePath();
  const w = useWallet();
  useEffect(() => void prover.warmup().catch(() => undefined), []); // fetch the circuit early

  const needsAccount = ["/", "/protect", "/providers", "/sessions"].includes(path);
  const screen =
    path === "/callback" ? <Callback /> :
    path === "/recovery" ? <Recovery /> :
    path === "/lost-device" ? <LostDevice /> :
    path === "/rotation" ? <Rotation /> :
    !w.account && needsAccount ? <Welcome /> :
    path === "/protect" ? <Protect /> :
    path === "/providers" ? <Providers /> :
    path === "/sessions" ? <Sessions /> :
    <Home />;

  return (
    <>
      {isDemoMode && (
        <div className="hazard" role="note">
          Demo on Stellar testnet. The Test provider is not secure, and recovery waits only {Math.round(deployments.accountConfig.recoveryDelaySecs / 60)} minutes.
        </div>
      )}
      <header className="top">
        <Link to="/" className="wordmark">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><circle cx="11" cy="16" r="7" fill="none" stroke="#A9781E" strokeWidth="3" /><path d="M18 16h11v4M25 16v3" stroke="#A9781E" strokeWidth="3" fill="none" /></svg>
          Sesame
        </Link>
        <span className="net">Testnet</span>
        <details>
          <summary className="linkish">Demo tools</summary>
          <div className="panel stack" style={{ position: "absolute", right: 16, zIndex: 5, width: 240 }}>
            <button className="linkish" onClick={() => navigate("/lost-device")}>Simulate lost device</button>
            <button className="linkish" onClick={() => navigate("/rotation")}>Key rotation demo</button>
            <button className="linkish" onClick={() => setState((s) => ({ debug: !s.debug }))}>{w.debug ? "Hide" : "Show"} debug panel</button>
          </div>
        </details>
      </header>
      <main>{screen}</main>
      {w.account && (
        <nav className="tabs" aria-label="Main">
          {TABS.map(([to, label]) => (
            <a key={to} href={to} aria-current={path === to ? "page" : undefined} onClick={(e) => (e.preventDefault(), navigate(to))}>{label}</a>
          ))}
        </nav>
      )}
      {w.debug && <DebugDrawer />}
    </>
  );
}
