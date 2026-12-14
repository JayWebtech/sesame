/** Human-readable names for contract error codes (see contracts/*). */
export const ERROR_NAMES: Record<number, string> = {
  // jwk_registry
  1: "NotWatcher", 2: "UnknownIssuer", 3: "IssuerExists", 4: "InvalidThreshold", 5: "KeyNotFound",
  6: "NotPending", 7: "WebProofNotConfigured", 8: "WebProofRejected", 9: "TooManyAuds", 10: "TooManyWatchers", 11: "TooManyKeys",
  // sesame_account
  100: "IdentityNotLinked", 101: "IdentityAlreadyLinked", 102: "IdentityMismatch", 103: "AudNotAllowed",
  104: "KeyNotValid", 105: "ProofExpired", 106: "ExpiryTooFar", 107: "EphemeralKeyUsed", 108: "InvalidProof",
  109: "MalformedPublicInputs", 110: "SessionNotFound", 111: "SessionExpired", 112: "RecoveryPending",
  113: "NoPendingRecovery", 114: "RecoveryNotReady", 115: "NotGuardian", 116: "AlreadyApproved", 117: "SameIdentity",
  118: "TooManyGuardians", 119: "GuardianExists", 120: "TooManySessions", 121: "InvalidConfig",
  // OpenZeppelin stellar-accounts policies
  3221: "SpendingLimitExceeded",
};

const HINTS: Record<string, string> = {
  KeyNotValid: "The provider's signing key is not active on-chain yet (watchers vote, then a delay applies).",
  ProofExpired: "The login proof expired. Sign in again.",
  EphemeralKeyUsed: "This login was already used. Sign in again.",
  AudNotAllowed: "This app's client id is not allowed for that provider on-chain.",
  RecoveryNotReady: "The recovery delay has not passed yet.",
  IdentityMismatch: "This account belongs to a different social identity.",
  SessionExpired: "Your session expired. Sign in again.",
  SpendingLimitExceeded: "This exceeds the session's spending limit. Approve it with your passkey instead.",
};

export function explainError(code: number | undefined, message = ""): string | undefined {
  if (code === undefined) {
    if (/Error\(Auth, InvalidAction\)/.test(message)) {
      return "Not authorized: the signature or session doesn't allow this (for example, it exceeds the session's spending limit or the session expired).";
    }
    return undefined;
  }
  const name = ERROR_NAMES[code] ?? `Error #${code}`;
  return HINTS[name] ? `${name}: ${HINTS[name]}` : name;
}
