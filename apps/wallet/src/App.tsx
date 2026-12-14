import { useEffect, useState } from "react";
import { initCrypto } from "@sesame-wallet/crypto-utils";
import { BugIcon, ClockIcon, CopyIcon, FlaskConicalIcon, KeyRoundIcon, LifeBuoyIcon, LogOutIcon, RefreshCwIcon, ShieldCheckIcon, SmartphoneIcon, WalletIcon, type LucideIcon } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Link } from "./components/common.js";
import { deployments, isDemoMode, REPO_URL, testProviderShown } from "./lib/config.js";
import { CONNECT_RESUME, prover } from "./lib/client.js";
import { short } from "./lib/hex.js";
import { logout, setState, useWallet } from "./lib/store.js";
import { usePath, navigate } from "./router.js";
import { Callback } from "./screens/Callback.js";
import { Connect } from "./screens/Connect.js";
import { Developers } from "./screens/Developers.js";
import { DebugDrawer } from "./screens/Debug.js";
import { Home } from "./screens/Home.js";
import { LostDevice } from "./screens/LostDevice.js";
import { Protect } from "./screens/Protect.js";
import { Providers } from "./screens/Providers.js";
import { Recovery } from "./screens/Recovery.js";
import { Rotation } from "./screens/Rotation.js";
import { Sessions } from "./screens/Sessions.js";
import { Welcome } from "./screens/Welcome.js";

const TABS: Array<[string, string, LucideIcon]> = [
  ["/", "Home", WalletIcon], ["/protect", "Protect", ShieldCheckIcon], ["/providers", "Providers", KeyRoundIcon],
  ["/sessions", "Sessions", ClockIcon], ["/recovery", "Recovery", LifeBuoyIcon],
];

export function App() {
  const path = usePath();
  const w = useWallet();
  const [confirmLogout, setConfirmLogout] = useState(false);
  useEffect(() => {
    void initCrypto().catch(() => undefined); // nonce hashing for the provider redirect
    void prover.warmup().catch(() => undefined); // fetch the circuit early
  }, []);

  const resumeConnect = pendingConnect();
  const needsAccount = ["/", "/protect", "/providers", "/sessions"].includes(path);
  const welcome = !w.account && needsAccount;
  const screen =
    path === "/callback" ? <Callback /> :
    path === "/connect" ? <Connect /> :
    path === "/developers" ? <Developers /> :
    path === "/recovery" ? <Recovery /> :
    path === "/lost-device" ? <LostDevice /> :
    path === "/rotation" ? <Rotation /> :
    welcome ? <Welcome /> :
    path === "/protect" ? <Protect /> :
    path === "/providers" ? <Providers /> :
    path === "/sessions" ? <Sessions /> :
    <Home />;

  return (
    <div className="flex min-h-dvh flex-col">
      {isDemoMode && (
        <div className="bg-banner px-4 py-2.5 text-center text-sm text-balance text-accent-foreground" role="note">
          Demo on Stellar testnet: recovery waits only {Math.round(deployments.accountConfig.recoveryDelaySecs / 60)} minutes.
          {testProviderShown() && " The test provider's signing key is public, so it is not secure."}
        </div>
      )}
      {resumeConnect && !["/connect", "/callback"].includes(path) && (
        <div className="border-b bg-accent px-4 py-2.5 text-center text-sm text-balance text-accent-foreground" role="note">
          Finishing a connection to {resumeConnect.host}: create your wallet and link Google or Apple under Providers, then{" "}
          <a href={resumeConnect.url}>continue to {resumeConnect.host}</a>.
        </div>
      )}
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 md:px-8">
          <Link to="/" className="flex items-center gap-2 text-xl font-medium text-foreground no-underline hover:no-underline">
            <svg className="size-7 text-link" viewBox="0 0 32 32" aria-hidden="true"><circle cx="11" cy="16" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M18 16h11v4M25 16v3" stroke="currentColor" strokeWidth="2.5" fill="none" /></svg>
            Sesame
          </Link>
          {welcome && (
            <nav className="hidden items-center gap-1 md:flex" aria-label="About Sesame">
              {([["#why", "Why Sesame"], ["#how", "How it works"], ["#security", "Security"], ["#tech", "Under the hood"], ["/developers", "Developers"], [REPO_URL, "GitHub"]] as const).map(([href, label]) => (
                <a key={href} href={href} {...(href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}
                  className="rounded-md px-3 py-2 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground hover:no-underline">{label}</a>
              ))}
            </nav>
          )}
          {w.account && (
            <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
              {TABS.map(([to, label]) => (
                <Link key={to} to={to} aria-current={path === to ? "page" : undefined} className={cn("rounded-md px-3 py-2 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground hover:no-underline", path === to && "text-foreground")}>
                  {label}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Badge variant="outline" className="hidden text-muted-foreground sm:inline-flex">Testnet</Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Demo tools"><FlaskConicalIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>Demo tools</DropdownMenuLabel>
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => navigate("/lost-device")}><SmartphoneIcon />Simulate a lost device</DropdownMenuItem>
                  {testProviderShown() && <DropdownMenuItem onSelect={() => navigate("/rotation")}><RefreshCwIcon />Key rotation demo</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => setState((s) => ({ debug: !s.debug }))}><BugIcon />{w.debug ? "Hide" : "Show"} debug panel</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {w.account && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="font-mono" aria-label="Account menu">{short(w.account, 4)}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel className="font-normal text-muted-foreground">{w.passkey ? "Passkey on this device" : "Signed in with a session"}</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(w.account!)}><CopyIcon />Copy wallet address</DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirmLogout(true)}><LogOutIcon />Log out</DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </header>

      <main className={cn("mx-auto w-full grow px-4 py-8 md:px-8 md:py-12", welcome || path === "/developers" ? "max-w-6xl" : "max-w-2xl", w.account && "pb-28 md:pb-12")}>{screen}</main>

      {w.account && (
        <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Main">
          {TABS.map(([to, label, Icon]) => (
            <a key={to} href={to} aria-current={path === to ? "page" : undefined} onClick={(e) => (e.preventDefault(), navigate(to))}
              className={cn("flex min-h-14 flex-col items-center justify-center gap-1 text-[0.7rem] text-muted-foreground no-underline hover:no-underline", path === to && "text-foreground")}>
              <Icon className={cn("size-5", path === to && "text-link")} aria-hidden="true" />
              {label}
            </a>
          ))}
        </nav>
      )}

      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Log out of this wallet?</AlertDialogTitle>
            <AlertDialogDescription>
              {w.passkey
                ? "This device forgets your sessions and activity. Your passkey unlocks the wallet again, and your funds stay on Stellar."
                : "This device forgets your session. Sign in with your provider again to get back in. Your funds stay on Stellar."}
              {w.saltKit.length > 0 && " You haven't downloaded your recovery kit yet; its salts are removed too."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => (logout(), navigate("/"))}>Log out</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {w.debug && <DebugDrawer />}
    </div>
  );
}

/** A connect request the user left to create a wallet first, if any. */
function pendingConnect(): { url: string; host: string } | undefined {
  const url = sessionStorage.getItem(CONNECT_RESUME);
  if (!url) return undefined;
  try {
    return { url, host: new URL(new URL(url).searchParams.get("return") ?? "").host };
  } catch {
    return undefined;
  }
}
