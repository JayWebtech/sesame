import { describe, expect, it } from "vitest";
import { correlationWarnings } from "../src/index.js";

const ids = (s: Parameters<typeof correlationWarnings>[0]) => correlationWarnings(s).map((w) => w.id);

describe("correlation warnings", () => {
  it("no recovery at all is critical", () => {
    expect(ids({ linkedProviders: [], guardians: 0 })).toEqual(["no-recovery"]);
  });
  it("passkey synced by Google with Google as the only recovery", () => {
    const w = correlationWarnings({ linkedProviders: ["google"], guardians: 0, passkeyHome: "google" });
    expect(w[0]!.id).toBe("passkey-and-recovery-same-company");
    expect(w[0]!.message).toContain("Your passkey is synced by Google and your only recovery is Google");
    expect(w[0]!.message).toContain("Add Apple or Facebook");
  });
  it("iCloud passkey with only Apple recovery", () => {
    expect(ids({ linkedProviders: ["apple"], guardians: 0, passkeyHome: "icloud" })).toEqual(["passkey-and-recovery-same-company"]);
  });
  it("a second, independent method clears the correlation warning", () => {
    expect(ids({ linkedProviders: ["google", "facebook"], guardians: 0, passkeyHome: "google" })).toEqual([]);
    expect(ids({ linkedProviders: ["google"], guardians: 1, passkeyHome: "google" })).toEqual([]);
  });
  it("a single unrelated provider is a plain warning", () => {
    expect(ids({ linkedProviders: ["facebook"], guardians: 0, passkeyHome: "icloud" })).toEqual(["single-recovery"]);
  });
  it("test-only recovery is flagged", () => {
    expect(ids({ linkedProviders: ["dev"], testProviders: ["dev"], guardians: 0 })).toEqual(["single-recovery", "test-only-recovery"]);
    expect(ids({ linkedProviders: ["dev", "google"], testProviders: ["dev"], guardians: 0 })).toEqual([]);
  });
});
