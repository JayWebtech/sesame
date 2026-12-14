import type { ReactNode } from "react";
import { BellRingIcon, CheckIcon, ClockIcon, XIcon, ExternalLinkIcon, FingerprintIcon, KeyRoundIcon, LifeBuoyIcon, ShieldCheckIcon, TriangleAlertIcon, UsersIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SESSION_SECS } from "../lib/client.js";
import { deployments, REPO_URL, urls } from "../lib/config.js";

/** The explainer below the Welcome hero: what Sesame is, how it works, what can go wrong. */
export function LandingSections() {
  const cfg = deployments.accountConfig;
  const delayMin = Math.round(cfg.recoveryDelaySecs / 60);
  const limit = Number(cfg.sessionSpendLimit) / 1e7;

  return (
    <>
      <Section id="why" title="Wallets make you pick: easy to use, or safe to lose" intro="Today a wallet hands you twelve words to guard, ties you to one company's cloud, or keeps your key for you. Sesame removes that choice.">
        <div className="grid overflow-hidden rounded-lg border md:grid-cols-2">
          <div className="flex flex-col gap-6 p-6 md:p-8">
            <h3 className="text-xl font-normal">The problem</h3>
            <ul className="flex flex-col gap-5">
              {[
                ["Seed phrases get lost or stolen", "Twelve words on paper are the only way back in. Lose them and the funds are gone; let someone see them and the funds are theirs."],
                ["A passkey wallet rides on one account", "Passkeys sync through iCloud or Google, so a lost phone is fine. Getting locked out of that account isn't: a website can reset you by email, but nobody can reset a wallet's contract, so the funds stay out of reach for good."],
                ["\"Social login\" usually means custody", "Social-login wallets today, such as Blux, Privy and Para, create keys that the provider manages or co-holds. The Stellar Development Foundation's own developer advocate has asked what happens to users if a provider like that disappears."],
                ["Recovery fails at the worst time", "When recovery depends on the same company as your passkey, one lost account takes out both."],
              ].map(([t, d]) => (
                <li key={t} className="flex gap-3">
                  <XIcon className="mt-1 size-4 shrink-0 text-destructive" aria-hidden="true" />
                  <div className="flex flex-col gap-1"><span>{t}</span><span className="text-pretty text-muted-foreground">{d}</span></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-6 border-t bg-accent/40 p-6 md:border-t-0 md:border-l md:p-8">
            <h3 className="text-xl font-normal">What Sesame does</h3>
            <ul className="flex flex-col gap-5">
              {[
                ["Your passkey is the key", "Face ID or your fingerprint controls a smart contract wallet on Stellar. There is no seed phrase."],
                ["A second way in, from a different company", "Keep your passkey in iCloud and link Google, or add a friend as a guardian. If one account locks you out, the other moves the wallet to a new passkey."],
                ["Nobody holds your keys, including us", "The link is a zero-knowledge proof checked on Stellar. The chain never sees your email, and Google never sees your wallet."],
                ["A stolen login can't take the wallet", `Recovery waits ${delayMin} minutes on this demo, and you can cancel it. Sign-in sessions are capped at ${limit} XLM a day.`],
              ].map(([t, d]) => (
                <li key={t} className="flex gap-3">
                  <CheckIcon className="mt-1 size-4 shrink-0 text-success" aria-hidden="true" />
                  <div className="flex flex-col gap-1"><span>{t}</span><span className="text-pretty text-muted-foreground">{d}</span></div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <Section id="how" title="How it works" intro="Your passkey controls the wallet. A second account you already have is the way back in.">
        <ol className="grid divide-y rounded-lg border md:grid-cols-3 md:divide-x md:divide-y-0">
          {[
            [FingerprintIcon, "Create it with a passkey", "Face ID or your fingerprint makes a key in your password manager, like iCloud Keychain or Google Password Manager, which syncs it to your other devices. Your wallet is a smart contract on Stellar that only that passkey controls. No seed phrase to write down."],
            [KeyRoundIcon, "Link a second account", "Sign in once with an account from a different company than your passkey, like Google if your passkey is in iCloud. A zero-knowledge proof links it to your wallet: Stellar never sees your email, and Google never sees your wallet."],
            [LifeBuoyIcon, "Locked out? Keep your wallet", `If you lose the account that holds your passkey, sign in with your linked account on any device. Recovery starts, waits ${delayMin} minutes on this demo, then a new passkey takes over. You can cancel a recovery you didn't start.`],
          ].map(([Icon, title, text], i) => {
            const I = Icon as typeof FingerprintIcon;
            return (
              <li key={i} className="flex flex-col gap-4 p-6 md:p-8">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm text-link">{i + 1}</span>
                  <I className="size-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <h3 className="text-xl font-normal">{title as string}</h3>
                <p className="text-pretty text-muted-foreground">{text as string}</p>
              </li>
            );
          })}
        </ol>
      </Section>

      <Section id="features" title="Everyday use, without the risk" intro="Your passkey stays in charge. Everything else has limits you can see.">
        <div className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
          <Feature icon={ClockIcon} title="Sign in on any device">
            Signing in with Google opens a session for up to {SESSION_SECS / 3600} hours. It can send up to {limit} XLM a day.
            Larger payments and security changes always need your passkey.
          </Feature>
          <Feature icon={UsersIcon} title="Guardians you trust">
            Add a friend's Stellar account as a guardian. Guardians can approve your recovery or cancel one they don't
            recognize, but they can never move your funds.
          </Feature>
          <Feature icon={BellRingIcon} title="Faster recovery with approvals">
            With {cfg.fastRecoveryApprovals} approvals from different providers or guardians, a recovery finishes right away
            instead of waiting.
          </Feature>
          <Feature icon={ShieldCheckIcon} title="Warnings before it's too late">
            The wallet tells you when your passkey and your recovery depend on the same company, so one lost account can't
            lock you out.
          </Feature>
        </div>
      </Section>

      <Section id="security" title="If something goes wrong" intro="Nobody holds your keys, including us. Here is what happens when a piece fails.">
        <dl className="divide-y border-y">
          {[
            ["You lose your phone", "Your passkey syncs through iCloud or Google. Sign in to that account on the new phone and carry on."],
            ["You're locked out of iCloud or Google", `Your passkey is stuck in that account. Sign in with a different provider you linked, or ask a guardian. After the waiting period, ${delayMin} minutes on this demo, a new passkey controls the wallet.`],
            ["Someone gets into your Google account", `The most they get is a session capped at ${limit} XLM a day, and a recovery you can cancel with your passkey, another provider or a guardian.`],
            ["Google changes its signing keys", "Three independent watchers copy the new keys to Stellar. Two of three must agree, then a delay passes, so a bad key can be cancelled before it counts."],
            ["The salt service goes away", "Download your recovery kit once. It holds the private number your proofs need, so recovery works without Sesame."],
            ["Sesame shuts down", "The code is open source, the team can't change your wallet's contract, and anyone can run the services. Your passkey keeps working."],
          ].map(([q, a]) => (
            <div key={q} className="grid gap-2 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-12">
              <dt className="text-lg">{q}</dt>
              <dd className="text-pretty text-muted-foreground">{a}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="tech" title="Under the hood" intro="Built on Stellar's smart accounts and a zero-knowledge proof made in your browser.">
        <dl className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2">
          {[
            ["Wallet", "OpenZeppelin smart account on Soroban, checked on-chain with a WebAuthn passkey"],
            ["Proof", "Noir circuit, UltraHonk proof of 14,592 bytes, made in the browser in 5–10 s"],
            ["On-chain check", "91.3M of Soroban's 400M CPU budget per verification"],
            ["What the chain sees", "Only hashes: the provider, its key, the app and a pseudonym. Never your email or name"],
            ["Provider keys", "jwk_registry contract, fed by 3 watchers: 2 must agree, then a delay"],
            ["Fees", "Paid by the Sesame relayer: 0.118 XLM for a session payment, 0.276 XLM to link a provider"],
          ].map(([k, v]) => (
            <div key={k} className="flex flex-col gap-1.5 bg-background p-5">
              <dt className="font-mono text-sm text-link">{k}</dt>
              <dd className="text-pretty">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">Timings measured on an Apple M4 against testnet. Phones were not measured yet.</p>
      </Section>

      <Alert className="border-warning/30">
        <TriangleAlertIcon className="text-warning" />
        <AlertTitle>Testnet only, not audited</AlertTitle>
        <AlertDescription className="text-pretty">
          Built for Stellar Hacks: Full Orbit. Known gaps: the three watchers run on one machine, proofs use the non-ZK
          UltraHonk flavour that Soroban's verifier accepts, so they may leak some information about the sign-in, and
          session keys live in this browser's storage.{" "}
          <a href={`${REPO_URL}#limitations-and-honest-status`} target="_blank" rel="noreferrer">Read the full list</a>.
        </AlertDescription>
      </Alert>

      <section className="flex flex-col items-start gap-6 rounded-xl bg-banner p-8 md:flex-row md:items-center md:justify-between md:p-12">
        <div className="flex flex-col gap-2">
          <h2 className="text-3xl font-light tracking-tight text-balance">Try it in two minutes</h2>
          <p className="text-pretty text-accent-foreground/80">Create a wallet, link Google, then tip a creator from the demo dApp without a wallet popup.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" onClick={() => document.getElementById("get-started")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
            <FingerprintIcon data-icon="inline-start" />Create wallet
          </Button>
          <Button size="lg" variant="outline" asChild>
            <a href={urls.dapp} target="_blank" rel="noreferrer">Open the demo dApp<ExternalLinkIcon data-icon="inline-end" /></a>
          </Button>
        </div>
      </section>

      <footer className="flex flex-col gap-2 border-t pt-8 text-sm text-muted-foreground sm:flex-row sm:justify-between">
        <span>Sesame: social recovery for Stellar passkey wallets.</span>
        <span className="flex gap-6">
          <a href="/developers">Add Sesame to your dApp</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">Source code on GitHub</a>
        </span>
      </footer>
    </>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-24 flex-col gap-10">
      <div className="flex max-w-2xl flex-col gap-3">
        <h2 id={`${id}-title`} className="text-3xl font-light tracking-tight text-balance md:text-4xl">{title}</h2>
        <p className="text-lg text-pretty text-muted-foreground">{intro}</p>
      </div>
      {children}
    </section>
  );
}

function Feature({ icon: Icon, title, children }: { icon: typeof ClockIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-link"><Icon className="size-5" aria-hidden="true" /></span>
      <div className="flex flex-col gap-1.5">
        <h3 className="text-lg font-normal">{title}</h3>
        <p className="text-pretty text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
