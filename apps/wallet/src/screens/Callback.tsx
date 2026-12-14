import { useEffect, useRef, useState } from "react";
import { parseAuthResponse } from "@sesame-wallet/providers";
import { buildConnectResponse, parseConnectRequest, type ConnectRequest, type LoginProof } from "@sesame-wallet/sdk";
import { FingerprintIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress, useTask } from "../components/common.js";
import { CONNECT_RESUME, owner, proveLogin, sesame, storeSession, takePendingLogin, tracked } from "../lib/client.js";
import { fromHex } from "../lib/hex.js";
import { getState, setState } from "../lib/store.js";
import { navigate } from "../router.js";

/** Finishes a provider redirect: proof first, then the intent's on-chain step. */
export function Callback() {
  const task = useTask();
  const started = useRef(false);
  const [needsPasskey, setNeedsPasskey] = useState<{ lp: LoginProof; provider: string } | null>(null);
  const [message, setMessage] = useState<string>();
  const [connecting, setConnecting] = useState<{ req: ConnectRequest; url: string }>();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const { idToken, state, error } = parseAuthResponse(location.href);
    history.replaceState(null, "", "/callback"); // drop the token from the address bar
    let pending: ReturnType<typeof takePendingLogin>;
    try {
      if (error) throw new Error(`The provider said: ${error}`);
      if (!idToken) throw new Error("The provider didn't return an ID token.");
      pending = takePendingLogin(state);
      if (!pending) throw new Error("No sign-in was in progress in this tab. Start again.");
    } catch (e) {
      setMessage((e as Error).message);
      return;
    }
    const p = pending;
    let lp: LoginProof;
    let req: ConnectRequest | undefined;
    let connectAccount: string | undefined;
    if (p.intent === "connect") {
      try {
        req = parseConnectRequest(p.connect ?? "");
        setConnecting({ req, url: p.connect! });
      } catch (e) {
        setMessage(`This connection request is no longer valid: ${(e as Error).message}`);
        return;
      }
    }
    void task.run([
      { label: "Prove your sign-in without revealing it", run: async (status) => (lp = await proveLogin(idToken!, p.ephemeral, p.provider, status)) },
      ...(p.intent === "signin" ? [
        { label: "Find your wallet", run: async () => {
          const account = await sesame.lookup(lp.issuerHash, lp.addressSeed);
          if (!account) throw new Error("No wallet is linked to this sign-in yet. Create a wallet, then link this provider under Providers.");
          setState({ account });
        } },
        { label: "Open a limited session", run: async () => {
          const r = await tracked("Signed in (session)", () => sesame.activateSession(getState().account!, lp));
          storeSession(lp, r.ruleId, p.provider);
          navigate("/");
        } },
      ] : []),
      ...(p.intent === "connect" ? [
        { label: "Find your wallet", run: async () => {
          // the wallet's own sign-in state on this device is left as it was
          connectAccount = await sesame.lookup(lp.issuerHash, lp.addressSeed);
          if (!connectAccount) throw new Error("No Sesame wallet is linked to this sign-in. Create a wallet and link this provider first.");
        } },
        { label: `Open a limited session for ${new URL(req!.returnUrl).host}`, run: async () => {
          const r = await sesame.activateSession(connectAccount!, lp);
          sessionStorage.removeItem(CONNECT_RESUME);
          location.assign(buildConnectResponse(req!, { account: connectAccount!, ruleId: r.ruleId }));
        } },
      ] : []),
      ...(p.intent === "link" ? [
        { label: "Ready to link", run: async () => setNeedsPasskey({ lp, provider: p.provider }) },
      ] : []),
      ...(p.intent === "recover" ? [
        { label: "Find your wallet", run: async () => {
          const account = await sesame.lookup(lp.issuerHash, lp.addressSeed);
          if (!account) throw new Error("No wallet is linked to this sign-in. Try another provider you linked.");
          setState({ account });
        } },
        { label: "Start the recovery waiting period", run: async () => {
          const np = getState().recoveryPasskey;
          if (!np) throw new Error("The new passkey for this recovery is missing. Start the recovery again.");
          await tracked("Recovery started", () => sesame.startRecovery(getState().account!, fromHex(np.publicKey), lp));
          navigate("/recovery");
        } },
      ] : []),
      ...(p.intent === "approve" ? [
        { label: "Approve the recovery", run: async () => {
          const pr = await sesame.pendingRecovery(p.account!);
          if (!pr) throw new Error("There's no recovery to approve.");
          await tracked("Recovery approved", () => sesame.approveRecoveryWithIdentity(p.account!, new Uint8Array(pr.new_passkey), lp));
          navigate("/recovery");
        } },
      ] : []),
      ...(p.intent === "cancel" ? [
        { label: "Cancel the recovery", run: async () => {
          await tracked("Recovery cancelled", () => sesame.cancelRecoveryWithIdentity(p.account!, lp));
          navigate("/recovery");
        } },
      ] : []),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const link = (lp: LoginProof) =>
    task.run([
      { label: "Confirm with your passkey", run: async () => tracked("Provider linked", async () => sesame.linkIdentity(await owner(), lp)) },
      { label: "Done", run: async () => {
        setState((s) => ({ saltKit: [...s.saltKit, { provider: needsPasskey!.provider as never, iss: lp.claims.iss, aud: lp.claims.aud, salt: "0x" + lp.salt.toString(16) }] }));
        navigate("/providers");
      } },
    ]);

  return (
    <Card className="mx-auto w-full max-w-lg">
      <CardHeader>
        <CardTitle className="text-xl">Finishing sign-in</CardTitle>
        <CardDescription>Your ID token stays on this device unless proving falls back to the Sesame prover server.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {message && <Alert variant="destructive" role="alert"><AlertDescription>{message}</AlertDescription></Alert>}
        <Progress steps={task.steps} error={task.error} />
      </CardContent>
      {connecting && task.error && !task.busy && (
        <CardFooter className="flex flex-col gap-2 sm:flex-row">
          <Button className="w-full sm:flex-1" onClick={() => (sessionStorage.setItem(CONNECT_RESUME, connecting.url), navigate("/"))}>Create a wallet</Button>
          <Button variant="outline" className="w-full sm:flex-1" onClick={() => (sessionStorage.removeItem(CONNECT_RESUME), location.assign(buildConnectResponse(connecting.req, { error: "failed" })))}>
            Return to {new URL(connecting.req.returnUrl).host}
          </Button>
        </CardFooter>
      )}
      {needsPasskey && !task.busy && (
        <CardFooter>
          <Button size="lg" className="w-full" onClick={() => link(needsPasskey.lp)}><FingerprintIcon data-icon="inline-start" />Link with your passkey</Button>
        </CardFooter>
      )}
    </Card>
  );
}
