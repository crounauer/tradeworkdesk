import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Loader2 } from "lucide-react";
import {
  getListApprovalRequestsQueryKey,
  useApproveApprovalRequest,
  useListApprovalRequests,
  useRejectApprovalRequest,
  type ApprovalMessagePreview,
  type ApprovalRequest,
  type ApprovalSchedule,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

const OUTCOMES: Record<ApprovalRequest["status"], string> = {
  pending: "Waiting",
  approved: "Approved, but the result wasn't recorded. Check before asking again",
  completed: "Approved",
  rejected: "Rejected",
  outdated: "Cancelled",
  expired: "Expired",
  failed: "Approved, but it may not have gone through",
};

const money = (value: number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
const when = (value: string) =>
  new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Plain dates are read as UTC and shown as UTC, so they never slip a day. */
const day = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function errorText(error: unknown): string {
  const data = (error as { data?: { error?: unknown } } | null)?.data;
  return typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.";
}

function askedBy(request: ApprovalRequest): string {
  const name = request.requested_by_name || "A former user";
  return request.requested_by_assistant ? `${name}'s AI assistant` : name;
}

function describeSlot({ date, time, end_date, duration_minutes }: ApprovalSchedule): string {
  const dates = end_date && end_date !== date ? `${day(date)} to ${day(end_date)}` : day(date);
  if (!time) return `${dates}, all day`;
  return `${dates} at ${time}${duration_minutes ? ` for ${duration_minutes} minutes` : ""}`;
}

/** What each kind of request is called, what approving it does, and what to say afterwards. */
function wording(request: ApprovalRequest): { title: string; approve: string; busy: string; effect: string; done: string; doneDetail: string } {
  const name = request.preview.customer_name;
  switch (request.action) {
    case "create_job_invoice":
      return { title: `Draft invoice for ${name}`, approve: "Approve and create draft", busy: "Creating draft...", effect: "Approving creates a draft. Nothing is sent to the customer.", done: "Draft invoice created", doneDetail: "It has not been sent to the customer." };
    case "create_quote":
      return { title: `Draft quote for ${name}`, approve: "Approve and create draft", busy: "Creating draft...", effect: `Approving creates a draft quote${request.preview.customer_id ? "" : " and adds the customer"}. Nothing is sent.`, done: "Draft quote created", doneDetail: "It has not been sent to the customer." };
    case "create_customer":
      return { title: `New customer: ${name}`, approve: "Approve and create customer", busy: "Creating customer...", effect: "Approving adds this customer. Nothing is sent to them.", done: "Customer created", doneDetail: "The customer has been added." };
    case "create_enquiry":
      return { title: `New enquiry from ${name}`, approve: "Approve and create enquiry", busy: "Creating enquiry...", effect: `Approving creates the enquiry${request.preview.creates_customer ? " and adds a customer" : ""}. It does not send an acknowledgement email.`, done: "Enquiry created", doneDetail: "No acknowledgement email was sent." };
    case "create_job":
      return { title: `Book a job for ${name}`, approve: "Approve and book", busy: "Booking...", effect: "Approving books the job and tells the engineer. It does not message the customer, but any automatic reminders you use will still go out.", done: "Job booked", doneDetail: "The customer has not been told." };
    case "move_job":
      return { title: `Move ${request.preview.job_ref} for ${name}`, approve: "Approve and move", busy: "Moving...", effect: "Approving moves the job. It does not message the customer, but any automatic reminders you use will still go out.", done: "Job moved", doneDetail: "The customer has not been told." };
    case "send_message":
      return { title: `Email to ${name}`, approve: "Approve and send", busy: "Sending...", effect: "Approving sends this email straight away. It can't be undone.", done: "Email sent", doneDetail: `Sent to ${request.preview.to_email}.` };
  }
}

function Notes({ items }: { items: Array<[string, string | null | undefined]> }) {
  const shown = items.filter((entry): entry is [string, string] => !!entry[1]);
  if (shown.length === 0) return null;
  return (
    <dl className="mt-4 space-y-3 rounded-lg bg-muted/50 p-3 text-sm">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className="font-medium">{label}</dt>
          <dd className="mt-0.5 whitespace-pre-line break-words text-muted-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface MoneyPreview {
  currency: string;
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  total: number;
}

function Charges({ preview, lines }: { preview: MoneyPreview; lines: Array<{ description: string; quantity: number; unit_price: number; total: number; note: string }> }) {
  return (
    <>
      <ul className="mt-4 divide-y border-y text-sm">
        {lines.map((line, index) => (
          <li key={index} className="flex items-start justify-between gap-4 py-2.5">
            <div className="min-w-0">
              <p className="break-words">{line.description}</p>
              <p className="text-xs text-muted-foreground tabular-nums">{line.quantity} × {money(line.unit_price, preview.currency)}{line.note && ` · ${line.note}`}</p>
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
    </>
  );
}

function Slot({ label, slot }: { label: string; slot: ApprovalSchedule }) {
  return (
    <div className="min-w-0 flex-1 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-medium">{describeSlot(slot)}</p>
      <p className="text-sm text-muted-foreground">{slot.engineer_name || "No engineer"}</p>
    </div>
  );
}

function Details({ request }: { request: ApprovalRequest }): ReactNode {
  switch (request.action) {
    case "create_job_invoice": {
      const { preview } = request;
      return (
        <>
          <Charges preview={preview} lines={preview.lines.map((line) => ({ ...line, note: line.to_order ? "still to order" : "" }))} />
          <Notes items={[["Work description", preview.works_order], ["Notes the customer will see", preview.customer_notes], ["Internal notes", preview.internal_notes]]} />
        </>
      );
    }
    case "create_quote": {
      const { preview } = request;
      const contact = preview.new_customer;
      return (
        <>
          <Charges preview={preview} lines={preview.lines.map((line) => ({ ...line, note: line.from_price_list ? "from your price list" : "not from your price list" }))} />
          <Notes items={[
            ["New customer to add", contact && [contact.email, contact.phone, contact.address].filter(Boolean).join("\n")],
            ["Property", preview.property_address],
            ["Work description", preview.works_order],
            ["Notes the customer will see", preview.customer_notes],
          ]} />
        </>
      );
    }
    case "create_customer": {
      const { preview } = request;
      return <Notes items={[
        ["Business name", preview.business_name],
        ["Email", preview.email],
        ["Phone", [preview.phone, preview.mobile].filter(Boolean).join("\n")],
        ["Address", preview.address],
        ["Notes", preview.notes],
      ]} />;
    }
    case "create_enquiry": {
      const { preview } = request;
      return <Notes items={[
        ["Source", preview.source],
        ["Priority", preview.priority],
        ["Email", preview.contact_email],
        ["Phone", preview.contact_phone],
        ["Address", preview.address],
        ["Description", preview.description],
        ["Notes", preview.notes],
      ]} />;
    }
    case "create_job": {
      const { preview } = request;
      return (
        <>
          <div className="mt-4 flex"><Slot label="Book for" slot={preview.schedule} /></div>
          <Notes items={[
            ["Address", preview.property_address],
            ["Work", [preview.service_name || preview.job_type, `${preview.priority} priority`].join(", ")],
            ["Description", preview.description],
          ]} />
        </>
      );
    }
    case "move_job": {
      const { preview } = request;
      return (
        <>
          <div className="mt-4 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <Slot label="From" slot={preview.from} />
            <ArrowRight className="mx-auto h-4 w-4 shrink-0 rotate-90 text-muted-foreground sm:rotate-0" aria-hidden="true" />
            <Slot label="To" slot={preview.to} />
          </div>
          <Notes items={[["Address", preview.property_address]]} />
        </>
      );
    }
    case "send_message":
      return null;
  }
}

function MessageFields({ id, preview, value, onChange, disabled }: {
  id: string; preview: ApprovalMessagePreview; value: { subject: string; body: string }; onChange: (value: { subject: string; body: string }) => void; disabled: boolean;
}) {
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm"><span className="text-muted-foreground">To </span><span className="font-medium break-all">{preview.to_email}</span></p>
      <div>
        <Label htmlFor={`subject-${id}`}>Subject</Label>
        <Input id={`subject-${id}`} className="mt-1" maxLength={200} disabled={disabled} value={value.subject} onChange={(event) => onChange({ ...value, subject: event.target.value })} />
      </div>
      <div>
        <Label htmlFor={`body-${id}`}>Message</Label>
        <Textarea id={`body-${id}`} className="mt-1 min-h-48" maxLength={5000} disabled={disabled} value={value.body} onChange={(event) => onChange({ ...value, body: event.target.value })} />
        <p className="mt-1 text-xs text-muted-foreground">You can change the wording before you send it.</p>
      </div>
    </div>
  );
}

/** The record this request is about, if there is one to open. */
function subject(request: ApprovalRequest): { href: string; label: string } | null {
  switch (request.action) {
    case "create_job_invoice":
    case "move_job":
      return { href: `/jobs/${request.preview.job_id}`, label: request.preview.job_ref };
    case "create_quote":
    case "send_message":
      if (request.preview.enquiry_id) return { href: `/enquiries/${request.preview.enquiry_id}`, label: "Enquiry" };
      return request.preview.customer_id ? { href: `/customers/${request.preview.customer_id}`, label: "Customer" } : null;
    case "create_customer":
      return request.preview.customer_id ? { href: `/customers/${request.preview.customer_id}`, label: "Customer" } : null;
    case "create_enquiry":
      return request.preview.customer_id ? { href: `/customers/${request.preview.customer_id}`, label: "Customer" } : null;
    case "create_job":
      return { href: `/customers/${request.preview.customer_id}`, label: "Customer" };
  }
}

function PendingRequest({ request }: { request: ApprovalRequest }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const original = request.action === "send_message" ? { subject: request.preview.subject, body: request.preview.body } : null;
  const [message, setMessage] = useState(original ?? { subject: "", body: "" });
  const approve = useApproveApprovalRequest();
  const reject = useRejectApprovalRequest();
  const words = wording(request);
  const about = subject(request);
  const incomplete = !!original && (!message.subject.trim() || !message.body.trim());

  const decide = async (decision: "approve" | "reject") => {
    setDeciding(decision);
    try {
      if (decision === "approve") {
        const edited = original && (message.subject !== original.subject || message.body !== original.body);
        const result = await approve.mutateAsync({ id: request.id, data: edited ? message : {} });
        toast({ title: result.invoice_number ? `${words.done}: ${result.invoice_number}` : words.done, description: words.doneDetail });
      } else {
        await reject.mutateAsync({ id: request.id });
        toast({ title: "Request rejected", description: "Nothing was done." });
      }
    } catch (error) {
      toast({ title: decision === "approve" ? "Not approved" : "Not rejected", description: errorText(error), variant: "destructive" });
    } finally {
      setDeciding(null);
      if (decision === "approve") await queryClient.invalidateQueries();
      else await queryClient.invalidateQueries({ queryKey: getListApprovalRequestsQueryKey() });
    }
  };

  return (
    <Card className="p-4 sm:p-6 border border-border/50 shadow-sm">
      <article aria-labelledby={`request-${request.id}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={`request-${request.id}`} className="font-bold text-lg break-words">{words.title}</h3>
            <p className="text-sm text-muted-foreground">
              {about && <><Link href={about.href} className="text-primary underline-offset-2 hover:underline">{about.label}</Link>{" · "}</>}
              Asked for by {askedBy(request)}, {when(request.created_at)}
            </p>
          </div>
          {"total" in request.preview && <p className="text-2xl font-bold tabular-nums">{money(request.preview.total, request.preview.currency)}</p>}
        </div>

        {request.preview.warnings.length > 0 && (
          <div className="mt-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p><span className="font-semibold">Check before approving:</span> {request.preview.warnings.join("; ")}.</p>
          </div>
        )}

        <Details request={request} />
        {request.action === "send_message" && (
          <MessageFields id={request.id} preview={request.preview} value={message} onChange={setMessage} disabled={!!deciding} />
        )}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">{words.effect} Expires {when(request.expires_at)}.</p>
          <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" className="min-h-11" disabled={!!deciding} onClick={() => void decide("reject")}>
              {deciding === "reject" ? "Rejecting..." : "Reject"}
            </Button>
            <Button className="min-h-11" disabled={!!deciding || incomplete} onClick={() => void decide("approve")}>
              {deciding === "approve" ? words.busy : words.approve}
            </Button>
          </div>
        </div>
      </article>
    </Card>
  );
}

function outcomeLink(request: ApprovalRequest): { href: string; label: string } | null {
  if (request.invoice_id) return { href: `/invoices/${request.invoice_id}`, label: `Open ${request.invoice_number}` };
  if (request.job_id) return { href: `/jobs/${request.job_id}`, label: "Open job" };
  if (request.enquiry_id) return { href: `/enquiries/${request.enquiry_id}`, label: "Open enquiry" };
  if (request.customer_id) return { href: `/customers/${request.customer_id}`, label: "Open customer" };
  return null;
}

function DecidedRequest({ request }: { request: ApprovalRequest }) {
  const link = outcomeLink(request);
  return (
    <div className="flex items-start justify-between gap-4 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium break-words">{wording(request).title}</p>
        {request.action === "send_message" && <p className="break-words text-muted-foreground">{request.preview.subject}{request.preview.edited ? " (edited before sending)" : ""}</p>}
        <p className="text-muted-foreground">
          {OUTCOMES[request.status]}
          {request.status !== "outdated" && request.decided_by_name && request.decided_at ? ` by ${request.decided_by_name}, ${when(request.decided_at)}` : ""}
        </p>
        {request.error && <p className="text-muted-foreground">{request.error}</p>}
        {link && (
          <Link href={link.href} className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {link.label}
          </Link>
        )}
      </div>
      {"total" in request.preview && <p className="shrink-0 tabular-nums">{money(request.preview.total, request.preview.currency)}</p>}
    </div>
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
                <p className="mt-1 text-sm text-muted-foreground">Ask your assistant to prepare a quote, invoice, customer, enquiry or job, and it will appear here.</p>
              </Card>
            )}
          </section>

          {decided.length > 0 && (
            <section aria-labelledby="recent-decisions">
              <h2 id="recent-decisions" className="mb-2 font-semibold">Recent decisions</h2>
              <Card className="divide-y border border-border/50 px-4 shadow-sm">
                {decided.map((request) => <DecidedRequest key={request.id} request={request} />)}
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
