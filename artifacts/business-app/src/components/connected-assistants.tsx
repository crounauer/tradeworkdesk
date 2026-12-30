import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import type { OAuthGrant } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase";

/** Hidden until the user has connected an assistant. */
export function ConnectedAssistants() {
  const { toast } = useToast();
  const [grants, setGrants] = useState<OAuthGrant[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // This errors while the OAuth server is switched off, which simply means there is nothing to show.
    supabase.auth.oauth.listGrants()
      .then(({ data }) => { if (active && Array.isArray(data)) setGrants(data); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const disconnect = async (grant: OAuthGrant) => {
    setRemoving(grant.client.id);
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
    setRemoving(null);
    if (error) {
      toast({ title: "Couldn't disconnect", description: "It still has access. Please try again.", variant: "destructive" });
      return;
    }
    setGrants((current) => current.filter(({ client }) => client.id !== grant.client.id));
    toast({ title: `${grant.client.name} disconnected` });
  };

  if (grants.length === 0) return null;

  return (
    <Card className="p-6 border border-border/50 shadow-sm">
      <h2 className="font-bold text-lg mb-1">Connected assistants</h2>
      <p className="text-sm text-muted-foreground mb-4">These AI assistants can look up your TradeWorkDesk data and prepare draft invoices for approval. They can't approve or change anything themselves.</p>
      <ul className="divide-y">
        {grants.map((grant) => (
          <li key={grant.client.id} className="flex items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Bot className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium break-words">{grant.client.name}</p>
                <p className="text-xs text-muted-foreground">Connected {new Date(grant.granted_at).toLocaleDateString("en-GB")}</p>
              </div>
            </div>
            <Button variant="outline" className="min-h-11" disabled={removing === grant.client.id} onClick={() => void disconnect(grant)} aria-label={`Disconnect ${grant.client.name}`}>
              {removing === grant.client.id ? "Disconnecting..." : "Disconnect"}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
