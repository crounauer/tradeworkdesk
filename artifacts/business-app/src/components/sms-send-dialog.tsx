import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { MessageSquare, Loader2, FileText, AlertTriangle, Pencil, ChevronDown } from "lucide-react";

interface SmsSendDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-filled destination phone number */
  destination?: string;
  initialContent?: string;
  /** Optional: link the SMS to a job */
  jobId?: string;
  /** Optional: link the SMS to a customer */
  customerId?: string;
  enquiryId?: string;
  invoiceOptions?: Array<{ id: string; invoice_number: string; status: string }>;
  initialInvoiceId?: string;
  invoiceLoadError?: boolean;
  /** Called after a message is sent successfully */
  onSent?: () => void;
}

interface SmsTemplate {
  id: string;
  name: string;
  content: string;
}

const MAX_CHARS = 160;

export function SmsSendDialog({ open, onOpenChange, destination = "", initialContent = "", jobId, customerId, enquiryId, invoiceOptions = [], initialInvoiceId = "", invoiceLoadError = false, onSent }: SmsSendDialogProps) {
  const { toast } = useToast();
  const [to, setTo] = useState(destination);
  const [sender, setSender] = useState("");
  const [content, setContent] = useState(initialContent);
  const [invoiceId, setInvoiceId] = useState(initialInvoiceId);
  const [sending, setSending] = useState(false);
  const [templateState, setTemplateState] = useState<
    { status: "loading" } | { status: "error"; message: string } | { status: "success"; templates: SmsTemplate[] }
  >({ status: "loading" });
  const [templateRetry, setTemplateRetry] = useState(0);
  const [defaultSender, setDefaultSender] = useState("TradeWork");
  const [lowCredits, setLowCredits] = useState<{ remaining: number; bundleSize: number } | null>(null);
  const [, navigate] = useLocation();
  const selectedInvoice = invoiceOptions.find(invoice => invoice.id === invoiceId);

  useEffect(() => {
    if (open && initialInvoiceId) setContent(prev => prev || "Please view your invoice:");
  }, [open, initialInvoiceId]);

  // Fetch company settings once on mount
  useEffect(() => {
    (async () => {
      try {
        const cs = await fetch(`${import.meta.env.BASE_URL}api/admin/company-settings`, { credentials: "include" }).then(r => r.ok ? r.json() : null) as { company_name?: string; sms_sender_name?: string } | null;
        const resolved = cs?.sms_sender_name?.trim() || cs?.company_name?.slice(0, 11) || "TradeWork";
        setDefaultSender(resolved);
        setSender(prev => prev === "" || prev === "TradeWork" ? resolved : prev);
      } catch { /* ignore */ }
    })();
  }, []);

  // Fetch templates each time dialog opens
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setTemplateState({ status: "loading" });
    (async () => {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/sms/templates`, {
          credentials: "include",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Request failed (${response.status}).`);
        const templates = await response.json() as SmsTemplate[];
        if (!Array.isArray(templates)) throw new Error("Unexpected response from the server.");
        if (!controller.signal.aborted) setTemplateState({ status: "success", templates });
      } catch (error) {
        if (!controller.signal.aborted) {
          setTemplateState({
            status: "error",
            message: error instanceof Error ? error.message : "Unexpected error.",
          });
        }
      }
    })();
    return () => controller.abort();
  }, [open, templateRetry]);

  // Reset fields when dialog opens
  const handleOpenChange = (v: boolean) => {
    if (v) {
      setTo(destination);
      setSender(defaultSender);
      setContent(initialContent);
    } else {
      setInvoiceId(initialInvoiceId);
    }
    onOpenChange(v);
  };

  const handleSend = async () => {
    if (!to.trim()) {
      toast({ title: "Phone number required", variant: "destructive" });
      return;
    }
    if (!content.trim()) {
      toast({ title: "Message is empty", variant: "destructive" });
      return;
    }

    setSending(true);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/${invoiceId ? `invoices/${encodeURIComponent(invoiceId)}/send-sms` : "sms/send"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          destination: to.trim(),
          content: content.trim(),
          sender_id: sender.trim() || defaultSender,
          job_id: jobId || undefined,
          customer_id: customerId || undefined,
          enquiry_id: enquiryId || undefined,
        }),
      });

      if (res.status === 402) {
        const { error } = await res.json() as { error: string };
        toast({ title: "Add-on required", description: error, variant: "destructive" });
        return;
      }

      if (!res.ok) {
        const { error } = await res.json() as { error?: string };
        throw new Error(error ?? "Failed to send SMS");
      }

      const data = await res.json() as { ok: boolean; credits_remaining?: number | null; bundle_size?: number | null; invoice_warning?: string };
      toast(data.invoice_warning
        ? { title: "SMS sent — review required", description: data.invoice_warning, variant: "destructive" }
        : { title: "SMS sent", description: `Message accepted for ${to.trim()}` });
      onSent?.();
      handleOpenChange(false);
      // Show low-credits warning if below 10% of bundle and still have some remaining
      if (data.credits_remaining != null && data.credits_remaining > 0 && data.credits_remaining < (data.bundle_size ?? 1000) * 0.1) {
        setLowCredits({ remaining: data.credits_remaining, bundleSize: data.bundle_size ?? 1000 });
      }
    } catch (err) {
      toast({
        title: "Failed to send",
        description: err instanceof Error ? err.message : "Unexpected error",
        variant: "destructive",
      });
    } finally {
      setSending(false);
    }
  };

  const linkLength = invoiceId ? `${window.location.origin}/api/public/invoice-view#`.length + 48 + 1 : 0;
  const remaining = MAX_CHARS - content.length - linkLength;
  const overLimit = remaining < 0;

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5" />
            Send SMS
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="sms-to">To (phone number)</Label>
            <Input
              id="sms-to"
              type="tel"
              placeholder="07700 900000"
              value={to}
              onChange={e => setTo(e.target.value)}
            />
          </div>

          {(invoiceOptions.length > 0 || invoiceLoadError) && (
            <div className="space-y-1.5">
              <Label htmlFor="sms-invoice">Include an invoice</Label>
              <select id="sms-invoice" value={invoiceId} onChange={e => {
                setInvoiceId(e.target.value);
                if (e.target.value) setContent(prev => prev || "Please view your invoice:");
              }} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                {!initialInvoiceId && <option value="">No invoice</option>}
                {invoiceOptions.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.invoice_number} — {invoice.status}</option>)}
              </select>
              {invoiceLoadError && <p className="text-xs text-destructive">Unable to load linked invoices.</p>}
              {selectedInvoice && <p className="text-xs text-muted-foreground">
                A secure link valid for 30 days will be added. Anyone with the link can view the invoice.
                {selectedInvoice.status === "draft" ? " The draft will be marked sent after the SMS is accepted." : ""}
              </p>}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="sms-sender">From (sender name, max 11 chars)</Label>
            <Input
              id="sms-sender"
              maxLength={11}
              placeholder="TradeWork"
              value={sender}
              onChange={e => setSender(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Shown as the sender on the recipient's phone.</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="sms-template">Use a template</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => window.open(`${import.meta.env.BASE_URL}admin/sms-templates`, "_blank", "noopener,noreferrer")}
              >
                <Pencil className="w-3.5 h-3.5 mr-1.5" />
                Edit templates
              </Button>
            </div>
            {templateState.status === "loading" ? (
              <p className="text-xs text-muted-foreground">Loading templates…</p>
            ) : templateState.status === "error" ? (
              <div role="alert" className="text-xs text-destructive">
                Unable to load templates. {templateState.message}{" "}
                <button type="button" className="underline" onClick={() => setTemplateRetry(n => n + 1)}>Try again</button>
              </div>
            ) : templateState.templates.length > 0 ? (
              <div className="relative">
                <FileText className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <select
                  id="sms-template"
                  defaultValue=""
                  className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-9 pr-9 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  onChange={e => {
                    const tmpl = templateState.templates.find(t => t.id === e.target.value);
                    if (tmpl) setContent(tmpl.content);
                  }}
                >
                  <option value="" disabled>Select a template…</option>
                  {templateState.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" aria-hidden="true" />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No templates yet. Create them in <a href="/admin/sms-templates" className="underline">Admin → SMS</a>.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between items-center">
              <Label htmlFor="sms-content">Message</Label>
              <span className={`text-xs ${overLimit ? "text-destructive font-semibold" : "text-muted-foreground"}`}>
                {invoiceId ? `Approximately ${remaining} chars remaining including link` : `${remaining} chars remaining`}
              </span>
            </div>
            <Textarea
              id="sms-content"
              rows={4}
              placeholder="Type your message here…"
              value={content}
              onChange={e => setContent(e.target.value)}
              className={overLimit ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {overLimit && (
              <p className="text-xs text-destructive">Message exceeds 160 characters and will be split into multiple SMS messages.</p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={sending}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSend} disabled={sending || !content.trim() || !to.trim()}>
            {sending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <MessageSquare className="w-4 h-4 mr-2" />}
            Send SMS
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={lowCredits !== null} onOpenChange={() => setLowCredits(null)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-orange-500" />
            SMS credits running low
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          You have <span className="font-semibold text-orange-600">{lowCredits?.remaining.toLocaleString()}</span> SMS credits remaining.
          Top up to avoid interruption.
        </p>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setLowCredits(null)}>Dismiss</Button>
          <Button onClick={() => { setLowCredits(null); navigate("/billing"); }}>Top Up Credits</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
