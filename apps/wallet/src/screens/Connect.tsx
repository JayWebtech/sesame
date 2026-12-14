import { useMemo, useState } from "react";
import { buildConnectResponse, parseConnectRequest, type ConnectRequest } from "@sesame-wallet/sdk";
import { BanIcon, CheckIcon, ClockIcon, WalletIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldSeparator } from "@/components/ui/field";
import { ProviderButton, TestTag } from "../components/common.js";
import { CONNECT_RESUME, friendlyError, startConnect } from "../lib/client.js";
import { deployments, readyProviders } from "../lib/config.js";
import { navigate } from "../router.js";

const limitXlm = Number(deployments.accountConfig.sessionSpendLimit) / 1e7;

function hoursFrom(secs: number): string {
  const h = secs / 3600;
  return h >= 1 ? `${Math.round(h * 10) / 10} hour${h === 1 ? "" : "s"}` : `${Math.round(secs / 60)} minutes`;
}

/** Consent screen for "Connect with Sesame": a dApp asks for a spend-capped session. */
export function Connect() {
  const [error, setError] = useState<string>();
  const parsed = useMemo((): { req?: ConnectRequest; problem?: string } => {
    try {
      const req = parseConnectRequest(location.href);
      const maxSecs = deployments.accountConfig.maxSessionSecs;
      if (Number(req.maxValidUntil) > Math.floor(Date.now() / 1000) + maxSecs) {
        return { problem: `The app asked for a session longer than this wallet allows (${hoursFrom(maxSecs)}).` };
      }
      return { req };
    } catch (e) {
      return { problem: (e as Error).message.replace(/^Sesame connect: /, "") };
    }
  }, []);

  if (!parsed.req) {
    return (
      <Card className="mx-auto w-full max-w-lg">
        <CardHeader>
          <CardTitle className="text-xl">This connection request can't be used</CardTitle>
          <CardDescription>Go back to the app and try again. If it keeps happening, the app's Sesame setup needs fixing.</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert variant="destructive" role="alert"><AlertDescription>{parsed.problem}</AlertDescription></Alert>
        </CardContent>
      </Card>
    );
  }

  const req = parsed.req;
  const host = new URL(req.returnUrl).host;
  const secs = Number(req.maxValidUntil) - Math.floor(Date.now() / 1000);
  const providers = readyProviders();
  const back = (err: string) => (sessionStorage.removeItem(CONNECT_RESUME), location.assign(buildConnectResponse(req, { error: err })));
  const go = async (id: Parameters<typeof startConnect>[0]) => {
    setError(undefined);
    try {
      await startConnect(id, req, location.href);
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  return (
    <Card className="mx-auto w-full max-w-lg">
      <CardHeader>
        <CardDescription>Connection request</CardDescription>
        <CardTitle className="text-2xl font-normal break-all">{host}</CardTitle>
        {req.appName && <CardDescription>Calls itself “{req.appName}”. Check the address above.</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ul className="flex flex-col gap-3">
          <li className="flex gap-3">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span>Send up to <span className="font-mono">{limitXlm} XLM</span> a day from your wallet</span>
          </li>
          <li className="flex gap-3">
            <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>For {hoursFrom(secs)}. You can revoke it sooner under Sessions.</span>
          </li>
          <li className="flex gap-3">
            <BanIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-pretty">It can't change your security, add providers or spend more than the limit. Those need your passkey.</span>
          </li>
        </ul>
        <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">sign in to approve</FieldSeparator>
        <div className="flex flex-col gap-3">
          {providers.map((p) => (
            <div key={p.config.id} className="flex flex-col gap-1">
              <ProviderButton id={p.config.id} label={`Continue with ${p.config.displayName}`} onClick={() => go(p.config.id)} />
              {p.config.isTest && <TestTag />}
            </div>
          ))}
          {providers.length === 0 && <Alert role="alert"><AlertDescription>No sign-in provider is set up on this wallet.</AlertDescription></Alert>}
          {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
        <Alert>
          <WalletIcon aria-hidden="true" />
          <AlertTitle>New to Sesame?</AlertTitle>
          <AlertDescription>
            Create a wallet and link Google or Apple first, then come back here.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => (sessionStorage.setItem(CONNECT_RESUME, location.href), navigate("/"))}>Create a wallet</Button>
          </AlertDescription>
        </Alert>
      </CardContent>
      <CardFooter>
        <Button variant="ghost" className="w-full" onClick={() => back("cancelled")}>Cancel and return to {host}</Button>
      </CardFooter>
    </Card>
  );
}
