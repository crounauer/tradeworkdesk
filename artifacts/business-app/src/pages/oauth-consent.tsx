import { useEffect, useState } from "react";
import { Bot, Check, Loader2, X } from "lucide-react";
import type { OAuthAuthorizationDetails } from "@supabase/supabase-js";
import { approveAssistantConnection } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";

const EXPIRED_MESSAGE = "This request has expired or is no longer valid. Go back to your assistant and connect again.";

function leaveTo(redirectUrl: string): void {
  const { protocol } = new URL(redirectUrl);
  if (["javascript:", "data:", "blob:", "vbscript:"].includes(protocol)) throw new Error("Unsafe redirect");
  window.location.assign(redirectUrl);
}

/**
 * Assistant sign-ins never count as two-factor verified, so for these accounts
 * the API must be told which connection this verified session approved.
 */
async function confirmTwoFactor(redirectUrl: string): Promise<void> {
  await approveAssistantConnection({ code: new URL(redirectUrl).searchParams.get("code") ?? "" });
}

function destinationLabel(redirectUri: string): string {
  try {
    const { host, protocol } = new URL(redirectUri);
    return host || protocol.replace(":", "");
  } catch {
    return redirectUri;
  }
}

export default function OAuthConsent() {
  const { profile } = useAuth();
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [reconnectUrl, setReconnectUrl] = useState<string | null>(null);
  const [usesTwoFactor, setUsesTwoFactor] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<"approve" | "deny" | null>(null);
  const isSuperAdmin = profile?.role === "super_admin";

  useEffect(() => {
    let active = true;
    const load = async () => {
      const authorizationId = new URLSearchParams(window.location.search).get("authorization_id");
      if (!authorizationId) throw new Error("Missing authorization_id");
      if (isSuperAdmin) {
        setProblem("Assistants can't connect to platform admin accounts. Sign in with a company account instead.");
        return;
      }

      const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assuranceError) throw assuranceError;
      if (!active) return;
      const twoFactor = assurance.nextLevel === "aal2";
      // The router is about to send them to enter their code, then back here.
      if (twoFactor && assurance.currentLevel !== "aal2") return;
      setUsesTwoFactor(twoFactor);

      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
      if (error) throw error;
      if (!active) return;
      if (!("redirect_url" in data)) setDetails(data);
      // Approved before, so Supabase skips the question. Two-factor accounts must still confirm it was them.
      else if (twoFactor) setReconnectUrl(data.redirect_url);
      else leaveTo(data.redirect_url);
    };
    load().catch(() => { if (active) setProblem(EXPIRED_MESSAGE); });
    return () => { active = false; };
  }, [isSuperAdmin]);

  const decide = async (decision: "approve" | "deny") => {
    if (!details) return;
    setDeciding(decision);
    try {
      const options = { skipBrowserRedirect: true };
      const { data, error } = decision === "approve"
        ? await supabase.auth.oauth.approveAuthorization(details.authorization_id, options)
        : await supabase.auth.oauth.denyAuthorization(details.authorization_id, options);
      if (error) throw error;
      if (decision === "approve" && usesTwoFactor) await confirmTwoFactor(data.redirect_url);
      leaveTo(data.redirect_url);
    } catch {
      setDetails(null);
      setProblem(EXPIRED_MESSAGE);
      setDeciding(null);
    }
  };

  const reconnect = async () => {
    if (!reconnectUrl) return;
    setDeciding("approve");
    try {
      await confirmTwoFactor(reconnectUrl);
      leaveTo(reconnectUrl);
    } catch {
      setReconnectUrl(null);
      setProblem(EXPIRED_MESSAGE);
      setDeciding(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-lg py-6">
      <Card className="p-6 border border-border/50 shadow-sm">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
          <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
        </div>
        {problem ? (
          <div role="alert">
            <h1 className="text-xl font-display font-bold">Can't connect this assistant</h1>
            <p className="mt-2 text-sm text-muted-foreground">{problem}</p>
          </div>
        ) : reconnectUrl ? (
          <>
            <h1 className="text-xl font-display font-bold">Reconnect your assistant?</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              You've allowed this assistant before. Only continue if you started this yourself. You'll be sent to <span className="font-medium text-foreground break-all">{destinationLabel(reconnectUrl)}</span>.
            </p>
            <div className="mt-5 flex justify-end">
              <Button className="min-h-11 w-full sm:w-auto" disabled={!!deciding} onClick={() => void reconnect()}>
                {deciding ? "Connecting..." : "Reconnect"}
              </Button>
            </div>
          </>
        ) : !details ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Checking this request...
          </p>
        ) : (
          <>
            <h1 className="text-xl font-display font-bold break-words">Connect {details.client.name} to TradeWorkDesk?</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              It will use your account, <span className="font-medium text-foreground break-all">{details.user.email}</span>, and see only what you can see.
            </p>

            <h2 className="mt-5 text-sm font-semibold">It can look up</h2>
            <ul className="mt-2 space-y-1.5 text-sm">
              {["Jobs and their descriptions, schedules, site addresses and appliances", "Customer names and addresses, staff names, and what people ask for in enquiries", "Free booking slots and your price list", "Invoices and quotes, if your role allows it"].map((item) => (
                <li key={item} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />{item}</li>
              ))}
            </ul>

            <h2 className="mt-5 text-sm font-semibold">It can prepare, for you to approve</h2>
            <ul className="mt-2 space-y-1.5 text-sm">
              <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />Draft invoices and quotes, bookings, job moves and customer emails, if your role allows it</li>
            </ul>

            <h2 className="mt-5 text-sm font-semibold">It can't</h2>
            <ul className="mt-2 space-y-1.5 text-sm">
              {["Approve its own requests, or change, send or delete anything without approval", "See job notes, files, phone numbers or email addresses"].map((item) => (
                <li key={item} className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />{item}</li>
              ))}
            </ul>

            <p className="mt-5 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
              Only continue if you started this yourself. You'll be sent to <span className="font-medium text-foreground break-all">{destinationLabel(details.redirect_uri)}</span>. What it looks up is shared with that company. You can disconnect it any time in My Account.
            </p>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" className="min-h-11" disabled={!!deciding} onClick={() => void decide("deny")}>
                {deciding === "deny" ? "Cancelling..." : "Cancel"}
              </Button>
              <Button className="min-h-11" disabled={!!deciding} onClick={() => void decide("approve")}>
                {deciding === "approve" ? "Connecting..." : "Allow access"}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
