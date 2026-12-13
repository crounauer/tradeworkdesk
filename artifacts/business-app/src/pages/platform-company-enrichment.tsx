import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type ReviewStatus = "pending" | "approved" | "rejected";
type Contact = { type: "email" | "phone"; value: string; source_url: string };
type Candidate = {
  id: string;
  company_number: string;
  source: "brave" | "overture";
  source_id: string;
  source_details: { release: string; place_id: string; addresses: Array<{ freeform?: string; locality?: string; postcode?: string }>; sources: Array<{ dataset?: string; license?: string }> } | null;
  website_url: string | null;
  search_url: string;
  search_title: string;
  search_description: string;
  contacts: Contact[];
  pages: string[];
  scrape_error: string | null;
  status: ReviewStatus;
  created_at: string;
  companies_house_businesses: { company_name: string; registered_town: string | null; registered_postcode: string | null };
};
type Job = { source: "brave" | "overture"; status: "queued" | "running" | "completed" | "failed"; total: number; completed: number; failed: number; error: string | null };
type Extraction = { job: { status: "queued" | "running" | "completed" | "failed"; progress: string; matches_count: number; error: string | null } | null; worker_online: boolean };
type CandidateList = { candidates: Candidate[]; total: number; pageSize: number };

async function responseError(response: Response, fallback: string): Promise<Error> {
  const body: { error?: string } = await response.json();
  return new Error(body.error || fallback);
}

export default function PlatformCompanyEnrichment() {
  const [confirmStart, setConfirmStart] = useState<"brave" | "overture" | "prepare" | null>(null);
  const [status, setStatus] = useState<ReviewStatus>("pending");
  const [page, setPage] = useState(0);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const job = useQuery<{ job: Job | null; configured: boolean; overture: { release: string; completed_at: string } | null }>({
    queryKey: ["companies-house-enrichment-job"],
    queryFn: async () => {
      const response = await fetch("/api/platform/companies-house-enrichment/job");
      if (!response.ok) throw new Error("Could not load pilot status.");
      return response.json();
    },
    refetchInterval: query => {
      const current = query.state.data?.job?.status;
      return current === "queued" || current === "running" ? 5000 : false;
    },
  });
  const running = job.data?.job?.status === "queued" || job.data?.job?.status === "running";
  const extraction = useQuery<Extraction>({
    queryKey: ["companies-house-overture-import"],
    queryFn: async () => {
      const response = await fetch("/api/platform/companies-house-enrichment/overture-import");
      if (!response.ok) throw new Error("Could not load Overture extraction status.");
      return response.json();
    },
    refetchInterval: 5000,
  });
  const extracting = extraction.data?.job?.status === "queued" || extraction.data?.job?.status === "running";
  useEffect(() => {
    if (extraction.data?.job?.status === "completed") {
      void queryClient.invalidateQueries({ queryKey: ["companies-house-enrichment-job"] });
    }
  }, [extraction.data?.job?.status, queryClient]);
  useEffect(() => {
    if (job.data?.job?.status === "completed" || job.data?.job?.status === "failed") {
      void queryClient.invalidateQueries({ queryKey: ["companies-house-enrichment-candidates"] });
    }
  }, [job.data?.job?.status, queryClient]);
  const candidates = useQuery<CandidateList>({
    queryKey: ["companies-house-enrichment-candidates", status, page],
    queryFn: async () => {
      const params = new URLSearchParams({ status, page: String(page) });
      const response = await fetch(`/api/platform/companies-house-enrichment/candidates?${params}`);
      if (!response.ok) throw new Error("Could not load review candidates.");
      return response.json();
    },
    refetchInterval: running ? 10_000 : false,
  });
  const start = useMutation({
    mutationFn: async (source: "brave" | "overture") => {
      const response = await fetch("/api/platform/companies-house-enrichment/job", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source }),
      });
      if (!response.ok) throw await responseError(response, "Could not start the pilot.");
      return response.json();
    },
    onSuccess: () => {
      setConfirmStart(null);
      void queryClient.invalidateQueries({ queryKey: ["companies-house-enrichment-job"] });
      toast({ title: "Enrichment pilot started" });
    },
    onError: (error: Error) => toast({ title: "Could not start pilot", description: error.message, variant: "destructive" }),
  });
  const prepare = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/platform/companies-house-enrichment/overture-import", { method: "POST" });
      if (!response.ok) throw await responseError(response, "Could not queue Overture extraction.");
      return response.json();
    },
    onSuccess: () => {
      setConfirmStart(null);
      void queryClient.invalidateQueries({ queryKey: ["companies-house-overture-import"] });
      toast({ title: "Overture extraction queued" });
    },
    onError: (error: Error) => toast({ title: "Could not queue extraction", description: error.message, variant: "destructive" }),
  });
  const review = useMutation({
    mutationFn: async ({ candidate, next }: { candidate: Candidate; next: ReviewStatus }) => {
      const response = await fetch(`/api/platform/companies-house-enrichment/candidates/${candidate.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next, expected_status: candidate.status }),
      });
      if (!response.ok) throw await responseError(response, "Could not save the review.");
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["companies-house-enrichment-candidates"] }); },
    onError: (error: Error) => {
      void queryClient.invalidateQueries({ queryKey: ["companies-house-enrichment-candidates"] });
      toast({ title: "Could not save review", description: error.message, variant: "destructive" });
    },
  });

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Website and contact research</CardTitle>
            <p className="text-sm text-muted-foreground mt-2">
              Search results are unverified suggestions. Review each website and its sources before approving.
              Approved details remain private and are not published.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setConfirmStart("prepare")} disabled={extracting || extraction.isLoading || extraction.isError || prepare.isPending}>
              Prepare Overture data
            </Button>
            <Button onClick={() => setConfirmStart("brave")} disabled={running || !job.data?.configured || job.isLoading || job.isError || start.isPending}>
              Run Brave pilot
            </Button>
            <Button onClick={() => setConfirmStart("overture")} disabled={running || !job.data?.overture || job.isLoading || job.isError || start.isPending}>
              Run Overture pilot
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {job.isError && <p className="text-destructive" role="alert">Could not load pilot status.</p>}
        {extraction.isError && <p className="text-destructive" role="alert">Could not load Overture extraction status.</p>}
        {extraction.data && !extraction.data.worker_online && (
          <p className="text-sm text-muted-foreground" role="status">Local Overture worker offline. Start it on your computer to process queued extracts.</p>
        )}
        {extraction.data?.job && (
          <div className="rounded-md bg-muted p-3 text-sm" role="status">
            Overture extraction: {extraction.data.job.status} &middot; {extraction.data.job.progress} &middot; {extraction.data.job.matches_count.toLocaleString("en-GB")} matches
            {extraction.data.job.error && <p className="text-destructive mt-1">{extraction.data.job.error}</p>}
          </div>
        )}
        {job.data && !job.data.configured && (
          <p className="text-destructive" role="alert">Brave Search is not configured. Set BRAVE_SEARCH_API_KEY on the API server.</p>
        )}
        {job.data && !job.data.overture && (
          <p className="text-sm text-muted-foreground">No Overture snapshot imported. Prepare Overture data first.</p>
        )}
        {job.data?.overture && <p className="text-sm text-muted-foreground">Overture snapshot: {job.data.overture.release}</p>}
        {job.data?.job && (
          <div className="rounded-md bg-muted p-3 text-sm" role="status">
            {job.data.job.source === "overture" ? "Overture" : "Brave"} pilot: {job.data.job.status} &middot; {job.data.job.completed + job.data.job.failed} of {job.data.job.total} processed
            {job.data.job.failed > 0 && ` · ${job.data.job.failed} failed`}
            {job.data.job.error && <p className="text-destructive mt-1">{job.data.job.error}</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {(["pending", "approved", "rejected"] as const).map(value => (
            <Button key={value} size="sm" variant={status === value ? "default" : "outline"}
              onClick={() => { setStatus(value); setPage(0); }}>
              {value === "pending" ? "Awaiting review" : value === "approved" ? "Approved" : "Rejected"}
            </Button>
          ))}
        </div>
        {candidates.isLoading ? (
          <p className="text-sm text-muted-foreground" role="status">Loading suggestions...</p>
        ) : candidates.isError ? (
          <p className="text-destructive" role="alert">Could not load review candidates.</p>
        ) : candidates.data && (
          <>
            <p className="text-sm text-muted-foreground">{candidates.data.total.toLocaleString("en-GB")} suggestions</p>
            {candidates.data.candidates.length === 0 && <p className="text-sm text-muted-foreground">No suggestions in this category.</p>}
            <div className="space-y-3">
              {candidates.data.candidates.map(candidate => (
                <div key={candidate.id} className="rounded-lg border p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{candidate.companies_house_businesses.company_name}</p>
                      <p className="text-sm text-muted-foreground">
                        {candidate.company_number} &middot; Registered location: {[candidate.companies_house_businesses.registered_town, candidate.companies_house_businesses.registered_postcode].filter(Boolean).join(", ") || "Not provided"}
                      </p>
                      <p className="text-xs text-muted-foreground">Collected: {new Date(candidate.created_at).toLocaleString("en-GB")}</p>
                    </div>
                    <Badge variant="secondary">{candidate.status}</Badge>
                  </div>
                  <div className="text-sm break-words">
                    <p>Source: {candidate.source === "overture" ? "Overture Maps Foundation" : "Brave Search"}</p>
                    {candidate.website_url && <p><a className="text-primary underline" href={candidate.website_url} target="_blank" rel="noopener noreferrer">{candidate.website_url}</a></p>}
                    <a className="text-primary underline" href={candidate.search_url} target="_blank" rel="noopener noreferrer">{candidate.source === "overture" ? "Overture Places information" : "Original search result"}</a>
                    {candidate.search_title && <p className="font-medium mt-1">{candidate.search_title}</p>}
                    {candidate.search_description && <p className="text-muted-foreground">{candidate.search_description}</p>}
                    {candidate.source === "overture" && candidate.source_details && (
                      <div className="text-muted-foreground">
                        <p>Place ID: {candidate.source_details.place_id} &middot; Release: {candidate.source_details.release}</p>
                        <p><a className="text-primary underline" href="https://explore.overturemaps.org/" target="_blank" rel="noopener noreferrer">Find this ID in Overture Explorer</a> (latest data may differ).</p>
                        {(candidate.source_details.addresses || []).map((address, index) => (
                          <p key={index}>Place address: {[address.freeform, address.locality, address.postcode].filter(Boolean).join(", ")}</p>
                        ))}
                        <p>Providers: {(candidate.source_details.sources || []).map(source => [source.dataset, source.license].filter(Boolean).join(" (") + (source.license ? ")" : "")).filter(Boolean).join(", ") || "Not specified"}</p>
                      </div>
                    )}
                  </div>
                  {candidate.contacts.length > 0 ? (
                    <ul className="space-y-1 text-sm">
                      {candidate.contacts.map((contact, index) => (
                        <li key={`${contact.type}-${contact.value}-${index}`} className="break-words">
                          {contact.type === "email" ? "Email" : "Phone"}: {contact.value}{" "}
                          <a className="text-primary underline" href={contact.source_url} target="_blank" rel="noopener noreferrer">Source</a>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-sm text-muted-foreground">No contact details found.</p>}
                  {candidate.scrape_error && <p className="text-sm text-destructive">Website not fully checked: {candidate.scrape_error}</p>}
                  <div className="flex flex-wrap gap-2">
                    {candidate.status === "pending" ? (
                      <>
                        <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ candidate, next: "approved" })}>Approve</Button>
                        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate({ candidate, next: "rejected" })}>Reject</Button>
                      </>
                    ) : (
                      <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate({ candidate, next: "pending" })}>Return to review</Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-muted-foreground">Page {page + 1}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 0 || candidates.isFetching} onClick={() => setPage(current => current - 1)}>Previous</Button>
                <Button size="sm" variant="outline" disabled={(page + 1) * candidates.data.pageSize >= candidates.data.total || candidates.isFetching} onClick={() => setPage(current => current + 1)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
      <Dialog open={confirmStart !== null} onOpenChange={open => { if (!open) setConfirmStart(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmStart === "prepare" ? "Prepare Overture data?" : "Start a 100-company pilot?"}</DialogTitle>
            <DialogDescription>
              {confirmStart === "prepare"
                ? "Your local worker will match all imported companies against the public Overture dataset. The scan can take a long time and transfer substantial data. Keep your computer and worker running; interrupted scans restart after around five minutes. Matches remain private."
                : <>{confirmStart === "brave"
                  ? "Up to 100 company names and registered towns will be sent to Brave Search. Search usage may be chargeable."
                  : "Up to 100 companies with possible matches will be checked against the imported Overture snapshot. Registered offices may differ from trading locations."}
                  {" "}The job continues in the background; interrupted requests may take around 15 minutes to resume. All suggestions require review and remain private.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmStart(null)}>Cancel</Button>
            <Button disabled={start.isPending || prepare.isPending || !confirmStart} onClick={() => {
              if (confirmStart === "prepare") prepare.mutate();
              else if (confirmStart) start.mutate(confirmStart);
            }}>{start.isPending || prepare.isPending ? "Starting..." : confirmStart === "prepare" ? "Queue extraction" : "Start pilot"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
