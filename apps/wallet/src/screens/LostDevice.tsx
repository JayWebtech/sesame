import { SmartphoneIcon } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { PageHeader } from "../components/common.js";
import { forgetDevice, useWallet } from "../lib/store.js";
import { navigate } from "../router.js";

export function LostDevice() {
  const w = useWallet();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Simulate a lost device">
        This makes the browser forget your passkey, sessions and wallet address, as if your phone was lost. The wallet
        itself stays on Stellar.
      </PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <p>Then choose <strong className="font-medium">Recover my wallet</strong>, sign in with a provider you linked, and watch the wait run.</p>
          <Alert><SmartphoneIcon /><AlertDescription>Your passkey stays saved in your password manager. The demo only forgets which passkey this wallet uses, so recovery makes a new one.</AlertDescription></Alert>
        </CardContent>
        <CardFooter>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="lg" disabled={!w.account}>Forget this device</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Forget this wallet on this device?</AlertDialogTitle>
                <AlertDialogDescription>Your funds stay on Stellar. To get back in you'll need a provider you linked, and the recovery wait.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => (forgetDevice(), navigate("/"))}>Forget this device</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardFooter>
      </Card>
    </div>
  );
}
