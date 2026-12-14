# Spikes and decision gate (M0)

Both spikes ran on 2026-12-12 on an Apple M4 / Stellar testnet. Decision: **GO**.

## Spike A: noir-jwt proves a Dev-Issuer JWT

- Circuit: vendored `noir-jwt` v0.5.1 (`circuits/vendor/jwt`; only dependency tags changed so it compiles on beta.9) + `noir-lang/poseidon` v0.2.6,
  Noir 1.0.0-beta.9, bb 0.87.0, UltraHonk with keccak transcript (what the Soroban verifier accepts).
- Size: 92,022 ACIR opcodes, 237,781 gates, for 1,536 bytes of signed JWT data.
- Proving: native `bb` about 1.25 s; bb.js in Node 4.4 s on 10 threads, 12.4 s on
  one thread; browser 5–10 s on 10 threads (see benchmarks.md).
- Proof 14,592 bytes, 7 public inputs.
- Found on the way:
  - Noir 1.0.0-beta.9 made `std::hash::poseidon2` private, so the circuit uses the
    pinned `noir-lang/poseidon` library and the TypeScript side uses bb.js Poseidon2;
    a cross-language test checks both agree.
  - The circuit rejects JWT `aud` arrays and tokens longer than 1,536 bytes.

## Spike B: UltraHonk verifier on testnet

- `ultrahonk_soroban_verifier` 0.1.1 inside `zk_verifier` (VK set in the constructor).
- `verify`: **91.3M CPU instructions** of the 400M per-transaction limit; 0.0061 XLM
  resource fee in simulation (`scripts/measure-verify.ts`). A full `link_identity`
  (passkey check + proof + storage) is 101M.
- Found on the way: calling `extend_ttl` inside `verify` made every verification pay
  rent; it was removed. The same pitfall later hit the account contract (instance
  TTL extension also extends the code entry: about 34 XLM per call), fixed with
  `extend_ttl_for_contract_instance`.

## Not done in M0

- **Real Google and Facebook tokens were not captured**: no OAuth client ids yet.
  Discovery documents and JWKS were checked instead (docs/providers.md).
- Mobile proving time not measured.

## Version decisions

| Component | Pinned | Why |
|---|---|---|
| soroban-sdk | 28.0.0 | OpenZeppelin `stellar-accounts` 0.8.0 and `ultrahonk_soroban_verifier` 0.1.1 (latest releases) require ^28. Built with stellar-cli 30.0.1; runs on Protocol 30. The spec asked for SDK 30. |
| Noir / bb / bb.js | 1.0.0-beta.9 / 0.87.0 / 0.87.0 | The verifier crate's supported proof format. |
| UltraHonk flavour | non-ZK, keccak | The only flavour the Soroban verifier accepts today. Privacy limitation, see threat-model.md. |
| Frontend | Vite 7 + React 19 | Static site with the COOP/COEP headers multithreaded proving needs; the spec suggested Next.js. |
