/** Plain-language warnings about recovery set-ups that fail together. */
export type PasskeyHome = "unknown" | "icloud" | "google" | "microsoft" | "password-manager" | "security-key";

export interface RecoverySetup {
  /** Provider ids of linked identities, e.g. ["google", "dev"]. */
  linkedProviders: string[];
  /** Provider ids that are test-only (their keys are public). */
  testProviders?: string[];
  guardians: number;
  /** Where the user says their passkey is synced. */
  passkeyHome?: PasskeyHome;
  providerNames?: Record<string, string>;
}

export interface CorrelationWarning {
  id: "no-recovery" | "single-recovery" | "passkey-and-recovery-same-company" | "test-only-recovery";
  severity: "critical" | "warning";
  message: string;
}

const HOME_PROVIDER: Partial<Record<PasskeyHome, string>> = { icloud: "apple", google: "google", microsoft: "microsoft" };
const COMPANY: Record<string, string> = { apple: "Apple", google: "Google", microsoft: "Microsoft" };

export function correlationWarnings(s: RecoverySetup): CorrelationWarning[] {
  const name = (id: string) => s.providerNames?.[id] ?? COMPANY[id] ?? id;
  const tests = new Set(s.testProviders ?? []);
  const real = s.linkedProviders.filter((p) => !tests.has(p));
  const methods = s.linkedProviders.length + s.guardians;
  const out: CorrelationWarning[] = [];
  if (methods === 0) {
    out.push({ id: "no-recovery", severity: "critical", message: "You have no way to recover this account. If you lose this device, the funds are gone. Link a sign-in provider or add a guardian." });
    return out;
  }
  const home = s.passkeyHome ? HOME_PROVIDER[s.passkeyHome] : undefined;
  if (home && s.guardians === 0 && real.length > 0 && real.every((p) => p === home)) {
    const others = ["Apple", "Facebook", "Google"].filter((c) => c !== COMPANY[home]).join(", ").replace(/, ([^,]*)$/, " or $1");
    out.push({
      id: "passkey-and-recovery-same-company", severity: "critical",
      message: `Your passkey is synced by ${COMPANY[home]} and your only recovery is ${COMPANY[home]}. If you lose that ${COMPANY[home]} account, you lose both. Add ${others}, or a guardian.`,
    });
  } else if (methods === 1) {
    const only = s.guardians ? "your guardian" : name(s.linkedProviders[0]!);
    out.push({ id: "single-recovery", severity: "warning", message: `You have only one way back in. If you lose access to ${only}, you can't recover this account. Add a second provider or a guardian.` });
  }
  if (real.length === 0 && s.guardians === 0) {
    out.push({ id: "test-only-recovery", severity: "warning", message: "Your only recovery is the Test provider, whose signing key is public: anyone could start a recovery. Link a real provider before holding real funds." });
  }
  return out;
}
