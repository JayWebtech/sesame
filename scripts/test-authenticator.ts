/**
 * TEST AUTHENTICATOR: a software P-256 key that produces real WebAuthn assertions
 * (authenticatorData + clientDataJSON + ECDSA signature) for headless e2e runs.
 * The browser wallet uses platform passkeys instead (packages/sdk/src/webauthn.ts).
 */
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { derToRawLowS, spkiToUncompressed, webauthnSigData, type ExternalSigner } from "@sesame-wallet/sdk";

export function softPasskey(verifier: string, origin = "http://localhost:3000") {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = spkiToUncompressed(new Uint8Array(publicKey.export({ format: "der", type: "spki" })));
  let counter = 0;
  const signer: ExternalSigner = {
    verifier,
    key: pub,
    async sign(digest) {
      const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(digest).toString("base64url"), origin }));
      const authData = Buffer.concat([createHash("sha256").update(new URL(origin).hostname).digest(), Buffer.from([0x05]), Buffer.alloc(4)]);
      authData.writeUInt32BE(++counter, 33);
      const msg = Buffer.concat([authData, createHash("sha256").update(clientData).digest()]);
      const der = createSign("sha256").update(msg).sign(privateKey);
      return webauthnSigData(derToRawLowS(new Uint8Array(der)), authData, clientData);
    },
  };
  return { publicKey: pub, signer };
}
