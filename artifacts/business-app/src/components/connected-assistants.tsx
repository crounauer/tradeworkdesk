import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bot } from "lucide-react";
import {
  disconnectAssistant, getListAssistantConnectionsQueryKey, useListAssistantConnections, type AssistantConnection,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase";

const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Hidden until the user has connected an assistant. */
export function ConnectedAssistants() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data } = useListAssistantConnections();
  const [removing, setRemoving] = useState<string | null>(null);
  const connections = data?.connections ?? [];

  const disconnect = async (connection: AssistantConnection) => {
    setRemoving(connection.client_id);
    try {
      await disconnectAssistant(connection.client_id);
      toast({ title: `${connection.client_name} disconnected` });
      // Access has already ended. This makes Supabase ask for approval again next time.
      await supabase.auth.oauth.revokeGrant({ clientId: connection.client_id }).catch(() => {});
    } catch {
      toast({ title: "Couldn't disconnect", description: "It still has access. Please try again.", variant: "destructive" });
    } finally {
      setRemoving(null);
      await queryClient.invalidateQueries({ queryKey: getListAssistantConnectionsQueryKey() });
    }
  };

  if (connections.length === 0) return null;

  return (
    <Card className="p-6 border border-border/50 shadow-sm">
      <h2 className="font-bold text-lg mb-1">Connected assistants</h2>
      <p className="text-sm text-muted-foreground mb-4">These AI assistants can look up your TradeWorkDesk data and prepare invoices, quotes, bookings and emails. Nothing they prepare happens until someone approves it. They stay connected when you sign out.</p>
      <ul className="divide-y">
        {connections.map((connection) => (
          <li key={connection.client_id} className="flex items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Bot className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium break-words">{connection.client_name}</p>
                <p className="text-xs text-muted-foreground">Connected {day(connection.connected_at)}. Last active {day(connection.last_renewed_at)}</p>
              </div>
            </div>
            <Button variant="outline" className="min-h-11" disabled={removing === connection.client_id} onClick={() => void disconnect(connection)} aria-label={`Disconnect ${connection.client_name}`}>
              {removing === connection.client_id ? "Disconnecting..." : "Disconnect"}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
