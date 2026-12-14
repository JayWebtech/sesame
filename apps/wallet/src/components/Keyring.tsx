import { FingerprintIcon, PlusIcon, UserRoundIcon } from "lucide-react";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import type { AccountData } from "../lib/account.js";
import { short } from "../lib/hex.js";
import { navigate } from "../router.js";
import { ProviderLogo } from "./ProviderLogo.js";

/** Every key that can open this account, plus empty slots for missing ones. */
export function Keyring({ data, devicePasskey }: { data: AccountData; devicePasskey: boolean }) {
  const guardians = data.status.guardians;
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="list" aria-label="Keys that can open this account">
      <Item variant="outline" role="listitem">
        <ItemMedia variant="icon"><FingerprintIcon className="text-link" /></ItemMedia>
        <ItemContent>
          <ItemTitle>Passkey</ItemTitle>
          <ItemDescription>{devicePasskey ? "On this device" : "On another device"}</ItemDescription>
        </ItemContent>
      </Item>
      {data.linked.map((l) => (
        <Item variant="outline" role="listitem" key={l.issuerHash}>
          <ItemMedia><ProviderLogo id={l.provider?.config.id} /></ItemMedia>
          <ItemContent>
            <ItemTitle>{l.provider?.config.displayName ?? "Unknown provider"}</ItemTitle>
            <ItemDescription>Recovery and sign-in</ItemDescription>
          </ItemContent>
        </Item>
      ))}
      {guardians.map((g) => (
        <Item variant="outline" role="listitem" key={g}>
          <ItemMedia variant="icon"><UserRoundIcon /></ItemMedia>
          <ItemContent>
            <ItemTitle>Guardian</ItemTitle>
            <ItemDescription className="font-mono">{short(g, 4)}</ItemDescription>
          </ItemContent>
        </Item>
      ))}
      {data.linked.length < 2 && <AddSlot title="Add a provider" description="Google and others" to="/providers" />}
      {guardians.length === 0 && <AddSlot title="Add a guardian" description="A person you trust" to="/protect" />}
    </div>
  );
}

function AddSlot({ title, description, to }: { title: string; description: string; to: string }) {
  return (
    <Item variant="outline" role="listitem" className="border-dashed text-muted-foreground" asChild>
      <a href={to} onClick={(e) => (e.preventDefault(), navigate(to))} className="no-underline hover:no-underline">
        <ItemMedia variant="icon"><PlusIcon /></ItemMedia>
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>
          <ItemDescription>{description}</ItemDescription>
        </ItemContent>
      </a>
    </Item>
  );
}
