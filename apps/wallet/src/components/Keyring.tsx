import type { AccountData } from "../lib/account.js";
import { short } from "../lib/hex.js";
import { navigate } from "../router.js";

/** Every key that can open this account, plus empty hooks for missing ones. */
export function Keyring({ data, devicePasskey }: { data: AccountData; devicePasskey: boolean }) {
  const guardians = data.status.guardians;
  return (
    <div className="keyring" role="list" aria-label="Keys that can open this account">
      <div role="listitem" className="key-tag kind-passkey">
        <strong>Passkey</strong>
        <span className="small">{devicePasskey ? "On this device" : "On another device"}</span>
      </div>
      {data.linked.map((l) => (
        <div role="listitem" key={l.issuerHash} className={`key-tag ${l.provider?.config.isTest ? "kind-test" : ""}`}>
          <strong>{l.provider?.config.displayName ?? "Unknown provider"}</strong>
          <span className="small">Recovery and sign-in</span>
        </div>
      ))}
      {guardians.map((g) => (
        <div role="listitem" key={g} className="key-tag">
          <strong>Guardian</strong>
          <span className="small mono">{short(g, 4)}</span>
        </div>
      ))}
      {data.linked.length < 2 && (
        <button className="key-tag empty" onClick={() => navigate("/providers")}>
          <strong>Add a provider</strong>
          <span className="small">Google, Facebook…</span>
        </button>
      )}
      {guardians.length === 0 && (
        <button className="key-tag empty" onClick={() => navigate("/protect")}>
          <strong>Add a guardian</strong>
          <span className="small">A person you trust</span>
        </button>
      )}
    </div>
  );
}
