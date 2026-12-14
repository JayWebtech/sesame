import { useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { deployments, REPO_URL } from "../lib/config.js";

/** npm package name; change here if it is published under another scope. */
const PKG = "@sesame-wallet/sdk";
const limitXlm = Number(deployments.accountConfig.sessionSpendLimit) / 1e7;
const maxHours = deployments.accountConfig.maxSessionSecs / 3600;

const TOC: Array<[string, string]> = [
  ["overview", "Overview"], ["flow", "How it works"], ["quick-start", "Quick start"], ["api", "API"],
  ["limits", "What a session can do"], ["security", "Security notes"], ["status", "Status"],
];

/** Developer guide: integrating "Connect with Sesame" into a dApp. */
export function Developers() {
  const wallet = location.origin;
  return (
    <div className="flex gap-12">
      <nav aria-label="On this page" className="sticky top-24 hidden h-fit w-44 shrink-0 flex-col gap-1 text-sm lg:flex">
        {TOC.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-md px-2 py-1.5 text-muted-foreground no-underline hover:bg-muted hover:text-foreground hover:no-underline">{label}</a>
        ))}
      </nav>
      <article className="flex min-w-0 max-w-3xl grow flex-col gap-14">
        <header id="overview" className="flex scroll-mt-24 flex-col gap-4">
          <p className="text-sm text-link">Developers</p>
          <h1 className="text-4xl font-light tracking-tight text-balance md:text-5xl">Add Sesame to your dApp</h1>
          <p className="text-lg text-pretty text-muted-foreground">
            Your users approve once with Google or Apple in their Sesame wallet. Your dApp gets a session key that can
            send up to {limitXlm} XLM a day from their Stellar smart account. You set up no OAuth client, and they need
            no seed phrase or browser extension.
          </p>
          <Alert>
            <AlertTitle>Testnet only, not audited</AlertTitle>
            <AlertDescription>Sesame runs on Stellar testnet. Don't build anything that moves real money on it yet.</AlertDescription>
          </Alert>
        </header>

        <Section id="flow" title="How it works">
          <ol className="flex flex-col gap-4">
            {[
              ["Your dApp makes a session key", "connect() creates an ed25519 key in the browser tab and keeps its secret half there. Only the public key goes to the wallet."],
              ["The user approves in their wallet", `The wallet shows your site's address, the spending limit and how long the session lasts. The user signs in with Google or Apple.`],
              ["The wallet proves the sign-in", "A zero-knowledge proof, made on the user's device, shows the sign-in is valid and commits to your session key. The ID token never reaches your dApp."],
              ["Stellar installs the session", "The user's account contract checks the proof and adds your key as a session signer, capped by a spending-limit policy. The Sesame relayer pays the fee."],
              ["The user comes back to you", "The wallet returns the account address in the URL fragment. completeConnect() checks it against the chain and gives you the session."],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-4">
                <span className="font-mono text-sm text-link">{i + 1}</span>
                <div className="flex flex-col gap-1"><span>{t}</span><span className="text-pretty text-muted-foreground">{d}</span></div>
              </li>
            ))}
          </ol>
          <p className="text-muted-foreground">
            Users without a Sesame wallet are guided to create one and link Google or Apple, then return to finish
            connecting. That takes two sign-ins, because each proof can be used only once.
          </p>
        </Section>

        <Section id="quick-start" title="Quick start">
          <Step n={1} title="Install">
            <Code>{`npm install ${PKG}`}</Code>
          </Step>
          <Step n={2} title="Send the user to their wallet">
            <Code>{`import { connect } from "${PKG}";

const WALLET = "${wallet}";

button.onclick = () =>
  connect({ walletUrl: WALLET, appName: "My dApp", validForSecs: 3600 });`}</Code>
          </Step>
          <Step n={3} title="Finish on the page the wallet returns to">
            <p className="text-muted-foreground">By default that is the page that called <code>connect()</code>. Run this on every load: it does nothing unless the wallet just sent the user back.</p>
            <Code>{`import { completeConnect, loadSesame } from "${PKG}";

const sesame = await loadSesame(WALLET);        // network, contracts and relayer
const session = await completeConnect(sesame);  // undefined on a normal page load`}</Code>
          </Step>
          <Step n={4} title="Spend from the session">
            <Code>{`if (session) {
  const tx = await sesame.transfer(
    session.account, session.eph, session.ruleId,
    recipient, 1_0000000n,                      // 1 XLM, in stroops
  );
  console.log("sent", tx.hash);
}`}</Code>
          </Step>
          <p className="text-muted-foreground">
            The <a href={`${location.origin}/dapp/`}>demo dApp</a> is a complete example in about 30 lines:{" "}
            <a href={`${REPO_URL}/blob/main/apps/demo-dapp/src/main.ts`} target="_blank" rel="noreferrer">apps/demo-dapp/src/main.ts</a>.
          </p>
        </Section>

        <Section id="api" title="API">
          <dl className="divide-y border-y">
            {([
              ["connect(options)", <>Sends the browser to the wallet. Options: <code>walletUrl</code> (required), <code>validForSecs</code> (default 3600, at most {maxHours} hours on this wallet), <code>returnUrl</code> (default: this page), <code>appName</code> (shown next to your address; not verified).</>],
              ["completeConnect(sesame)", <>Reads the wallet's answer from the URL, removes it from the address bar, checks it matches this tab's request and that the account really has a session for your key. Returns <code>{"{ account, ruleId, eph, validUntil }"}</code>, or <code>undefined</code> when the page wasn't opened by the wallet. Throws if the user cancelled or anything doesn't match.</>],
              ["loadSesame(walletUrl)", <>A client for the wallet's network, contracts and relayer, read from <code>{wallet}/sesame.json</code>.</>],
              ["sesame.transfer(account, eph, ruleId, to, amount)", <>Sends XLM from the user's account with the session key. <code>amount</code> is in stroops (1 XLM = 10,000,000). The relayer pays the network fee. The result includes the transaction <code>hash</code>.</>],
              ["sesame.balance(account)", <>The account's XLM balance in stroops.</>],
            ] as Array<[string, ReactNode]>).map(([name, desc]) => (
              <div key={name} className="grid gap-2 py-5 md:grid-cols-[minmax(0,15rem)_1fr] md:gap-8">
                <dt className="font-mono text-sm break-words text-foreground">{name}</dt>
                <dd className="text-pretty text-muted-foreground">{desc}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground">
            Errors from <code>completeConnect</code> start with “Sesame connect:”. The wallet returns{" "}
            <code>cancelled</code> when the user cancels and <code>failed</code> when sign-in or the proof fails.
          </p>
        </Section>

        <Section id="limits" title="What a session can do">
          <ul className="flex flex-col gap-3 text-pretty text-muted-foreground">
            <li><span className="text-foreground">Send XLM, up to {limitXlm} XLM a day.</span> A spending-limit policy on the account enforces the cap, not your code.</li>
            <li><span className="text-foreground">Last up to {maxHours} hours</span> on this wallet's accounts. The user can revoke it sooner under Sessions in their wallet.</li>
            <li><span className="text-foreground">Nothing else.</span> A session can only call the XLM token contract. Other contracts, larger payments and security changes need the user's passkey, in their wallet.</li>
          </ul>
        </Section>

        <Section id="security" title="Security notes">
          <ul className="flex flex-col gap-3 text-pretty text-muted-foreground">
            <li>The session key lives in the <code>sessionStorage</code> of the tab that called <code>connect()</code>, and closing the tab loses it. If you store <code>session</code> elsewhere, anyone who can read it can spend up to the limit until it expires.</li>
            <li>Your return URL must use https; http is allowed only for localhost. The wallet shows its address to the user, so serve your dApp from the domain users expect.</li>
            <li>Your dApp never sees the user's email, ID token or passkey. The chain sees only hashes.</li>
            <li>Don't trust the URL fragment alone. <code>completeConnect()</code> confirms the session on-chain before returning it.</li>
          </ul>
        </Section>

        <Section id="status" title="Status">
          <ul className="flex flex-col gap-3 text-pretty text-muted-foreground">
            <li>Stellar testnet only. The contracts and services are not audited.</li>
            <li>This wallet's relayer pays every fee and is rate-limited. Its testnet faucet can run dry.</li>
            <li>
              The SDK also bundles the proof tooling (bb.js). <code>connect()</code> doesn't use it, but your bundler may
              still include it.
            </li>
          </ul>
          <p className="text-muted-foreground">
            Source, contracts and the full limitations list: <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>.
          </p>
        </Section>
      </article>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-24 flex-col gap-5">
      <h2 id={`${id}-title`} className="text-2xl font-normal tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="flex items-baseline gap-3"><span className="font-mono text-sm text-link">{n}</span>{title}</h3>
      {children}
    </div>
  );
}

function Code({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(children).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)));
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border bg-card p-4 pr-14 font-mono text-sm leading-relaxed"><code>{children}</code></pre>
      <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2 bg-card" onClick={copy} aria-label={copied ? "Copied" : "Copy code"}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  );
}
