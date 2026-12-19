import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";

type Source<T> = {
  status: "available" | "not_connected" | "not_selected" | "unavailable";
  metrics: T | null;
  fetchedAt: string | null;
  timeZone: string | null;
  note: string;
};
type Report = {
  id: string;
  period_start: string;
  period_end: string;
  status: "running" | "complete" | "failed";
  sources: {
    analytics: Source<{ pageViews: number; users: number; sessions: number }>;
    searchConsole: Source<{ clicks: number; impressions: number; clickThroughRate: number | null; averagePosition: number | null }>;
  } | null;
  analysis: {
    summary: string;
    observations: string[];
    recommendations: Array<{ priority: string; title: string; reason: string; action: string }>;
  } | null;
  error: string | null;
  created_at: string;
  expires_at: string;
};
type ReportPage = { reports: Report[]; has_more: boolean };
const PAGE_SIZE = 30;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
  return body as T;
}

export default function GoogleWebsiteReports() {
  const { profile } = useAuth();
  const role = profile?.role || "";
  const canRead = ["admin", "office_staff", "bookkeeper", "accountant", "super_admin"].includes(role);
  const isAdmin = role === "admin" || role === "super_admin";
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const { data, isLoading, error } = useQuery<ReportPage>({
    queryKey: ["/api/website/google-reports", offset],
    queryFn: () => request(`/api/website/google-reports?offset=${offset}`),
    enabled: canRead,
    retry: false,
    refetchInterval: (query) => query.state.data?.reports.some((report) => report.status === "running") ? 5000 : false,
  });
  if (!canRead) return null;

  const reports = data?.reports || [];
  const selected = reports.find((report) => report.id === selectedId) || reports[0];
  const analytics = selected?.sources?.analytics;
  const search = selected?.sources?.searchConsole;

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Google AI website reports</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Reports cover 28 days ending three days ago. GA4 and Search Console measure different things and use their own time zones.
          Reports are kept for 12 months. Search queries and page addresses are not included.
        </p>
        <Link href="/website/settings?tab=analytics" className="text-sm text-primary underline">Manage Google connections</Link>
        {isAdmin && (
          <div className="space-y-2 rounded border p-3">
            <p className="text-sm">Report generation is unavailable while prepaid AI billing is being prepared. Reports will cost 5 AI credits each.</p>
            <Button type="button" size="sm" disabled>Generate report</Button>
          </div>
        )}
        {isLoading && <p className="text-sm">Loading reports...</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load reports."}</p>}
        {!isLoading && !error && reports.length === 0 && <p className="text-sm text-muted-foreground">No Google AI reports on this page.</p>}
        {reports.length > 0 && (
          <>
            <label className="block text-sm" htmlFor="google-report-selection">Report</label>
            <select id="google-report-selection" className="w-full rounded border bg-background p-2 text-sm" value={selected?.id || ""} onChange={(event) => setSelectedId(event.target.value)}>
              {reports.map((report) => <option key={report.id} value={report.id}>{report.period_start} to {report.period_end} — {report.status} ({new Date(report.created_at).toLocaleString("en-GB")})</option>)}
            </select>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={offset === 0} onClick={() => { setSelectedId(""); setOffset(Math.max(0, offset - PAGE_SIZE)); }}>Newer</Button>
              <Button type="button" size="sm" variant="outline" disabled={!data?.has_more} onClick={() => { setSelectedId(""); setOffset(offset + PAGE_SIZE); }}>Older</Button>
            </div>
          </>
        )}
        {selected?.status === "running" && <p className="text-sm">Report generation is in progress.</p>}
        {selected?.status === "failed" && <p role="alert" className="text-sm text-destructive">{selected.error || "Report generation failed."}</p>}
        {selected?.sources && (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded border p-3 text-sm space-y-1">
              <strong>Google Analytics 4 — {analytics?.status.replaceAll("_", " ")}</strong>
              {analytics?.metrics && <p>Page views: {analytics.metrics.pageViews.toLocaleString()} · Users: {analytics.metrics.users.toLocaleString()} · Sessions: {analytics.metrics.sessions.toLocaleString()}</p>}
              <p className="text-xs text-muted-foreground">{analytics?.note}{analytics?.timeZone ? ` Time zone: ${analytics.timeZone}.` : ""}</p>
              {analytics?.fetchedAt && <p className="text-xs text-muted-foreground">Fetched {new Date(analytics.fetchedAt).toLocaleString("en-GB")}</p>}
            </div>
            <div className="rounded border p-3 text-sm space-y-1">
              <strong>Search Console — {search?.status.replaceAll("_", " ")}</strong>
              {search?.metrics && <p>Clicks: {search.metrics.clicks.toLocaleString()} · Impressions: {search.metrics.impressions.toLocaleString()} · CTR: {search.metrics.clickThroughRate === null ? "Not available" : `${(search.metrics.clickThroughRate * 100).toFixed(1)}%`} · Position: {search.metrics.averagePosition === null ? "Not available" : search.metrics.averagePosition.toFixed(1)}</p>}
              <p className="text-xs text-muted-foreground">{search?.note}</p>
              {search?.fetchedAt && <p className="text-xs text-muted-foreground">Fetched {new Date(search.fetchedAt).toLocaleString("en-GB")}</p>}
            </div>
          </div>
        )}
        {selected?.analysis && (
          <div className="space-y-3 text-sm">
            <div><h3 className="font-semibold">AI summary</h3><p>{selected.analysis.summary}</p></div>
            {selected.analysis.observations.length > 0 && <div><h3 className="font-semibold">Observations</h3><ul className="list-disc pl-5">{selected.analysis.observations.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
            {selected.analysis.recommendations.length > 0 && <div><h3 className="font-semibold">Recommended actions</h3><ul className="space-y-2">{selected.analysis.recommendations.map((item, index) => <li key={index}><strong>{item.title} ({item.priority})</strong><p>{item.reason}</p><p>{item.action}</p></li>)}</ul></div>}
            <p className="text-xs text-muted-foreground">AI recommendations are advisory. No website changes were made.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
