import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";

type Provider = "analytics" | "search_console";
type Connection = { provider: Provider; selected_property: string | null; connected_at: string };
type Property = { id: string; name: string };
const services: Array<{ id: Provider; label: string }> = [
  { id: "analytics", label: "Google Analytics 4" },
  { id: "search_console", label: "Google Search Console" },
];

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export default function GoogleWebsiteConnections() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === "admin" || profile?.role === "super_admin";
  const queryClient = useQueryClient();
  const popup = useRef<Window | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [properties, setProperties] = useState<{ provider: Provider; items: Property[] } | null>(null);
  const { data: connections = [], isLoading, error } = useQuery<Connection[]>({
    queryKey: ["/api/website/google"],
    queryFn: () => request("/api/website/google"),
    enabled: isAdmin,
    retry: false,
  });

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== popup.current) return;
      const data = event.data as { type?: string; code?: string; state?: string; error?: string } | null;
      if (data?.type !== "website-google-oauth") return;
      popup.current = null;
      if (data.error || !data.code || !data.state) {
        setMessage("Google connection was cancelled or failed. Please try again.");
        setBusy(false);
        return;
      }
      void request("/api/website/google/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: data.code, state: data.state }),
      }).then(() => {
        setMessage("Google account connected. Select a property below.");
        void queryClient.invalidateQueries({ queryKey: ["/api/website/google"] });
      }).catch((err: Error) => setMessage(err.message)).finally(() => setBusy(false));
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [queryClient]);

  if (!isAdmin) return null;

  const connect = async (provider: Provider) => {
    setMessage("");
    const child = window.open("", "google-website-oauth", "width=600,height=720");
    if (!child) { setMessage("Allow pop-ups to connect Google."); return; }
    popup.current = child;
    setBusy(true);
    try {
      const result = await request<{ url: string; origin: string }>(`/api/website/google/${provider}/start`, { method: "POST" });
      if (result.origin !== window.location.origin) throw new Error(`Open ${result.origin} to connect Google.`);
      child.location.href = result.url;
      setMessage("Complete the Google connection in the pop-up, then return here.");
    } catch (err) {
      child.close();
      popup.current = null;
      setMessage(err instanceof Error ? err.message : "Could not connect Google.");
    } finally {
      setBusy(false);
    }
  };

  const loadProperties = async (provider: Provider) => {
    setBusy(true);
    setMessage("");
    try {
      const items = await request<Property[]>(`/api/website/google/${provider}/properties`);
      setProperties({ provider, items });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not load Google properties.");
    } finally { setBusy(false); }
  };

  const selectProperty = async (provider: Provider, property: string) => {
    if (!property) return;
    setBusy(true);
    setMessage("");
    try {
      await request(`/api/website/google/${provider}/property`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ property }),
      });
      setProperties(null);
      setMessage("Property selected.");
      await queryClient.invalidateQueries({ queryKey: ["/api/website/google"] });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not select property.");
    } finally { setBusy(false); }
  };

  const disconnect = async (provider: Provider) => {
    setBusy(true);
    setMessage("");
    try {
      await request(`/api/website/google/${provider}`, { method: "DELETE" });
      setProperties(null);
      setMessage("Disconnected from TradeWorkDesk. You can also remove access from your Google account.");
      await queryClient.invalidateQueries({ queryKey: ["/api/website/google"] });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not disconnect.");
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Google reporting connections</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">Connect your own Google account with read-only access. These connections are separate from the tracking codes below. Scheduled AI reports are not yet available.</p>
        {isLoading && <p className="text-sm">Loading connections...</p>}
        {error && <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load connections."}</p>}
        {services.map(({ id, label }) => {
          const connection = connections.find((item) => item.provider === id);
          return (
            <div key={id} className="space-y-2 rounded border p-3">
              <div className="text-sm"><strong>{label}</strong> — {connection ? "Connected" : "Not connected"}</div>
              {connection?.selected_property && <p className="text-xs text-muted-foreground">Selected property: {connection.selected_property}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy || isLoading || !!error} onClick={() => void connect(id)}>{connection ? "Reconnect" : "Connect"}</Button>
                {connection && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void loadProperties(id)}>Choose property</Button>}
                {connection && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void disconnect(id)}>Disconnect</Button>}
              </div>
              {properties?.provider === id && (
                <div className="space-y-1">
                  <label htmlFor={`google-property-${id}`} className="text-sm">Select a property</label>
                  <select id={`google-property-${id}`} className="w-full rounded border bg-background p-2 text-sm" defaultValue="" disabled={busy} onChange={(event) => void selectProperty(id, event.target.value)}>
                    <option value="">Choose a property</option>
                    {properties.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  {properties.items.length === 0 && <p className="text-sm text-muted-foreground">No accessible properties found.</p>}
                </div>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">Properties must match active website domains. Search Console domain-wide properties are not supported yet; use a URL-prefix property.</p>
        {message && <p role="status" className="text-sm">{message}</p>}
      </CardContent>
    </Card>
  );
}
