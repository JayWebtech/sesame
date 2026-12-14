import { describe, expect, it } from "vitest";
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { invokeFn } from "@sesame-wallet/sdk";
import { check, decode, PolicyError, type PolicyContext } from "../src/policy.js";

const C = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const RELAYER = Keypair.random().publicKey();
const ACCOUNT = C(1), FACTORY = C(2), TOKEN = C(3), DAPP = C(4), OTHER = C(5);
const ctx: PolicyContext = {
  relayer: RELAYER, factory: FACTORY, sessionToken: TOKEN, extraContracts: [DAPP],
  isSesameAccount: async (a) => a === ACCOUNT,
};
const inv = (contract: string) => new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: "f", args: [] })),
  subInvocations: [],
});
const addrEntry = (who: string) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: new Address(who).toScAddress(), nonce: 1n, signatureExpirationLedger: 10, signature: xdr.ScVal.scvVoid() })),
  rootInvocation: inv(ACCOUNT),
});
const sourceEntry = () => new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: inv(ACCOUNT) });
const body = (contract: string, method: string, args: xdr.ScVal[] = [], auth: xdr.SorobanAuthorizationEntry[] = []) =>
  ({ func: invokeFn(contract, method, args).toXdr("base64"), auth: auth.map((a) => a.toXdr("base64")) });
const run = (b: unknown) => check(decode(b), ctx);
const a = (x: string) => new Address(x).toScVal();

describe("relayer policy", () => {
  it("allows account creation, Sesame account calls, session transfers and allow-listed dapps", async () => {
    await run(body(FACTORY, "create_account", [nativeToScVal(new Uint8Array(65))]));
    await run(body(ACCOUNT, "activate_session"));
    await run(body(ACCOUNT, "link_identity", [], [addrEntry(ACCOUNT)]));
    await run(body(TOKEN, "transfer", [a(ACCOUNT), a(OTHER), nativeToScVal(1n, { type: "i128" })], [addrEntry(ACCOUNT)]));
    await run(body(DAPP, "anything"));
  });
  it("rejects source-account credentials and entries for the relayer itself", async () => {
    await expect(run(body(ACCOUNT, "link_identity", [], [sourceEntry()]))).rejects.toThrow(/source-account/);
    await expect(run(body(ACCOUNT, "link_identity", [], [addrEntry(RELAYER)]))).rejects.toThrow(/relayer address/);
  });
  it("rejects unknown contracts and non-allow-listed methods", async () => {
    await expect(run(body(OTHER, "drain"))).rejects.toBeInstanceOf(PolicyError);
    await expect(run(body(FACTORY, "set_account_template"))).rejects.toThrow(/not relayed/);
    await expect(run(body(TOKEN, "approve", [a(ACCOUNT)]))).rejects.toThrow(/not relayed/);
    await expect(run(body(TOKEN, "transfer", [a(OTHER), a(ACCOUNT), nativeToScVal(1n, { type: "i128" })]))).rejects.toThrow(/Sesame account/);
  });
  it("rejects malformed bodies and non-invoke host functions", () => {
    expect(() => decode({})).toThrow(PolicyError);
    expect(() => decode({ func: "!!", auth: [] })).toThrow(/invalid XDR/);
    expect(() => decode({ ...body(ACCOUNT, "x"), auth: Array(5).fill(addrEntry(ACCOUNT).toXdr("base64")) })).toThrow(/too many/);
    const upload = xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array([0, 97, 115, 109]));
    expect(() => decode({ func: upload.toXdr("base64"), auth: [] })).toThrow(/only contract invocations/);
  });
});
