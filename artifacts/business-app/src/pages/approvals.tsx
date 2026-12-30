import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Loader2 } from "lucide-react";
import {
  getListApprovalRequestsQueryKey,
  useApproveApprovalRequest,
  useListApprovalRequests,
  useRejectApprovalRequest,
  type ApprovalRequest,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { invoiceKeys } from "@/hooks/use-invoices";
import { useToast } from "@/hooks/use-toast";

const OUTCOMES: Record<ApprovalRequest["status"], string> = {
  pending: "Waiting",
  approved: "Approved, but the result wasn't recorded. Check the job's invoices",
  completed: "Approved",
  rejected: "Rejected",
  outdated: "Cancelled",
  expired: "Expired",
  failed: "Approved, but the draft failed",
};

const money = (value: number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
const when = (value: string) =>
  new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function errorText(error: unknown): string {
  const data = (error as { data?: { error?: unknown } } | null)?.data;
  return typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.";
}

function askedBy(request: ApprovalRequest): string {
  const name = request.requested_by_name || "A former user";
  return request.requested_by_assistant ? `${name}'s AI assistant` : name;
}

function PendingRequest({ request }: { request: ApprovalRequest }) {
  const { preview } = request;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const approve = useApproveApprovalRequest();
  const reject = useRejectApprovalRequest();

  const decide = async (decision: "approve" | "reject") => {
    setDeciding(decision);
    try {
      const result = await (decision === "approve" ? approve : reject).mutateAsync({ id: request.id });
      toast(decision === "approve"
        ? { title: `Draft invoice ${result.invoice_number} created`, description: "It has not been sent to the customer." }
        : { title: "Request rejected", description: "No invoice was created." });
    } catch (error) {
      toast({ title: decision === "approve" ? "Not approved" : "Not rejected", description: errorText(error), variant: "destructive" });
    } finally {
      setDeciding(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListApprovalRequestsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: invoiceKeys.all }),
      ]);
    }
  };

  const texts = [
    ["Work description", preview.works_order],
    ["Notes the customer will see", preview.customer_notes],
    ["Internal notes", preview.internal_notes],
  ].filter((entry): entry is [string, string] => !!entry[1]);

  return (
    <Card className="p-4 sm:p-6 border border-border/50 shadow-sm">
      <article aria-labelledby={`request-${request.id}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={`request-${request.id}`} className="font-bold text-lg break-words">Draft invoice for {preview.customer_name}</h3>
            <p className="text-sm text-muted-foreground">
              <Link href={`/jobs/${preview.job_id}`} className="text-primary underline-offset-2 hover:underline">{preview.job_ref}</Link>
              {" · "}Asked for by {askedBy(request)}, {when(request.created_at)}
            </p>
          </div>
          <p className="text-2xl font-bold tabular-nums">{money(preview.total, preview.currency)}</p>
        </div>

        {preview.warnings.length > 0 && (
          <div className="mt-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p><span className="font-semibold">Check before approving:</span> {preview.warnings.join("; ")}.</p>
          </div>
        )}

        <ul className="mt-4 divide-y border-y text-sm">
          {preview.lines.map((line, index) => (
            <li key={index} className="flex items-start justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <p className="break-words">{line.description}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {line.quantity} × {money(line.unit_price, preview.currency)}{line.to_order ? " · still to order" : ""}
                </p>
              </div>
              <p className="shrink-0 font-medium tabular-nums">{money(line.total, preview.currency)}</p>
            </li>
          ))}
        </ul>
        <dl className="ml-auto mt-3 grid w-full max-w-60 grid-cols-2 gap-y-1 text-sm tabular-nums">
          <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right">{money(preview.subtotal, preview.currency)}</dd>
          <dt className="text-muted-foreground">VAT ({preview.vat_rate}%)</dt><dd className="text-right">{money(preview.vat_amount, preview.currency)}</dd>
          <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{money(preview.total, preview.currency)}</dd>
        </dl>

        {texts.length > 0 && (
          <dl className="mt-4 space-y-3 rounded-lg bg-muted/50 p-3 text-sm">
            {texts.map(([label, text]) => (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd className="mt-0.5 whitespace-pre-line break-words text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">Approving creates a draft. Nothing is sent to the customer. Expires {when(request.expires_at)}.</p>
          <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" className="min-h-11" disabled={!!deciding} onClick={() => void decide("reject")}>
              {deciding === "reject" ? "Rejecting..." : "Reject"}
            </Button>
            <Button className="min-h-11" disabled={!!deciding} onClick={() => void decide("approve")}>
              {deciding === "approve" ? "Creating draft..." : "Approve and create draft"}
            </Button>
          </div>
        </div>
      </article>
    </Card>
  );
}

export default function Approvals() {
  const { data, isLoading, error, refetch } = useListApprovalRequests();
  const requests = data?.requests ?? [];
  const pending = requests.filter((request) => request.status === "pending");
  const decided = requests.filter((request) => request.status !== "pending");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-foreground">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">Work your AI assistant has prepared. Nothing happens until someone here approves it.</p>
      </div>

      {isLoading ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading approvals...
        </p>
      ) : error ? (
        <Card role="alert" className="p-6 text-sm">
          <p>{errorText(error)}</p>
          <Button variant="outline" className="mt-3 min-h-11" onClick={() => void refetch()}>Try again</Button>
        </Card>
      ) : (
        <>
          <section aria-label="Waiting for a decision" className="space-y-4">
            {pending.map((request) => <PendingRequest key={request.id} request={request} />)}
            {pending.length === 0 && (
              <Card className="flex flex-col items-center p-8 text-center">
                <ClipboardCheck className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
                <p className="mt-3 font-medium">Nothing waiting for approval</p>
                <p className="mt-1 text-sm text-muted-foreground">Ask your assistant to prepare an invoice for a completed job and it will appear here.</p>
              </Card>
            )}
          </section>

          {decided.length > 0 && (
            <section aria-labelledby="recent-decisions">
              <h2 id="recent-decisions" className="mb-2 font-semibold">Recent decisions</h2>
              <Card className="divide-y border border-border/50 px-4 shadow-sm">
                {decided.map((request) => (
                  <div key={request.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{request.preview.customer_name}, {request.preview.job_ref}</p>
                      <p className="text-muted-foreground">
                        {OUTCOMES[request.status]}
                        {request.status !== "outdated" && request.decided_by_name && request.decided_at ? ` by ${request.decided_by_name}, ${when(request.decided_at)}` : ""}
                      </p>
                      {request.error && <p className="text-muted-foreground">{request.error}</p>}
                      {request.invoice_id && (
                        <Link href={`/invoices/${request.invoice_id}`} className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Open {request.invoice_number}
                        </Link>
                      )}
                    </div>
                    <p className="shrink-0 tabular-nums">{money(request.preview.total, request.preview.currency)}</p>
                  </div>
                ))}
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
