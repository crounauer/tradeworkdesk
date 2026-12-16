import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { BookingConfirmationPanel } from "@/components/booking-confirmation-panel";
import { Link, useLocation } from "wouter";
import {
  Package, CheckCircle2, CalendarPlus, XCircle, Clock,
  ArrowRight, AlertTriangle, ChevronLeft, ChevronRight, ExternalLink, Briefcase, CheckCheck, AlertCircle, Trash2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatJobClashConflict, type JobClashConflict } from "@/lib/job-clash";

type LeaveConflict = {
  technician_id: string;
  technician_name: string | null;
  holiday_type: "technician_leave" | "technician_away" | "technician_sick";
  holiday_name: string;
  start_date: string;
  end_date: string;
};

function formatLeaveConflict(conflict: LeaveConflict): string {
  const typeLabel = conflict.holiday_type.replace("technician_", "").replace(/_/g, " ");
  const start = new Date(`${conflict.start_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const end = new Date(`${conflict.end_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `${conflict.technician_name || "Selected technician"} is unavailable for ${conflict.holiday_name} (${typeLabel}) from ${start} to ${end}.`;
}

interface FollowUp {
  id: string;
  tenant_id: string;
  original_job_id: string | null;
  customer_id: string;
  property_id: string | null;
  work_description: string | null;
  parts_description: string | null;
  expected_parts_date: string | null;
  status: string;
  new_job_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string | null;
  property_address: string | null;
  property_postcode: string | null;
  original_job_ref: string | null;
  original_job_status: string | null;
  original_job_type: string | null;
  original_job_technician_id: string | null;
  creator_name: string | null;
}

interface FollowUpsResponse {
  follow_ups: FollowUp[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

const STATUS_TABS = [
  { value: "", label: "All", icon: Package },
  { value: "awaiting_parts", label: "Awaiting Parts", icon: Clock },
  { value: "parts_arrived", label: "Parts Arrived", icon: CheckCircle2 },
  { value: "booked", label: "Booked", icon: CalendarPlus },
  { value: "completed", label: "Completed", icon: CheckCheck },
  { value: "cancelled", label: "Cancelled", icon: XCircle },
] as const;

const statusColors: Record<string, string> = {
  awaiting_parts: "bg-orange-100 text-orange-700",
  parts_arrived: "bg-emerald-100 text-emerald-700",
  booked: "bg-blue-100 text-blue-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-slate-100 text-slate-500",
};

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function isOverdue(expectedDate: string | null, status: string): boolean {
  if (!expectedDate || status !== "awaiting_parts") return false;
  return new Date(expectedDate) < new Date(new Date().toISOString().split("T")[0]);
}

export default function FollowUps() {
  const [activeTab, setActiveTab] = useState("");
  const [page, setPage] = useState(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FollowUp | null>(null);
  const [reopenedJobId, setReopenedJobId] = useState<string | null>(null);
  const { toast } = useToast();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const [, navigate] = useLocation();

  const isAdmin = profile?.role === "admin" || profile?.role === "office_staff" || profile?.role === "super_admin";

  const { data, isLoading } = useQuery<FollowUpsResponse>({
    queryKey: ["follow-ups", activeTab, page],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (activeTab) params.set("status", activeTab);
      params.set("page", String(page));
      params.set("limit", "20");
      const res = await fetch(`/api/follow-ups?${params}`);
      if (!res.ok) throw new Error("Failed to fetch follow-ups");
      return res.json();
    },
  });

  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get("open");
    if (!requestedId || !data?.follow_ups) return;
    const requestedFollowUp = data.follow_ups.find((followUp) => followUp.id === requestedId);
    if (requestedFollowUp && requestedFollowUp.status !== "booked" && requestedFollowUp.status !== "cancelled" && requestedFollowUp.status !== "completed") {
      setBookingId(requestedId);
    }
  }, [data?.follow_ups]);

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...body }: { id: string; status?: string; notes?: string; work_description?: string; parts_description?: string; expected_parts_date?: string | null }) => {
      const res = await fetch(`/api/follow-ups/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to update");
      }
      return res.json() as Promise<{ follow_up_warning?: string }>;
    },
    onMutate: async ({ id, ...updates }) => {
      await qc.cancelQueries({ queryKey: ["follow-ups"] });
      const previousFollowUps = qc.getQueriesData<FollowUpsResponse>({ queryKey: ["follow-ups"] });

      qc.setQueriesData<FollowUpsResponse>({ queryKey: ["follow-ups"] }, (current) => {
        if (!current?.follow_ups) return current;
        return {
          ...current,
          follow_ups: current.follow_ups.map((followUp) => {
            if (followUp.id !== id) return followUp;
            const nextExpectedDate = updates.status === "parts_arrived"
              ? null
              : (updates.expected_parts_date !== undefined ? updates.expected_parts_date : followUp.expected_parts_date);
            return {
              ...followUp,
              ...updates,
              expected_parts_date: nextExpectedDate,
            };
          }),
        };
      });

      return { previousFollowUps };
    },
    onError: (err: Error, _variables, context) => {
      context?.previousFollowUps?.forEach(([queryKey, previousData]) => {
        qc.setQueryData(queryKey, previousData);
      });
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["follow-ups"] });
      qc.invalidateQueries({ queryKey: ["homepage"] });
      qc.invalidateQueries({ queryKey: ["me-init"] });
      qc.invalidateQueries({ queryKey: ["customer-jobs"] });
      qc.invalidateQueries({ queryKey: ["job-follow-up-summary"] });
      qc.invalidateQueries({ queryKey: ["/api/jobs"] });
      qc.invalidateQueries({ queryKey: ["/api/calendar"] });
      toast({ title: "Follow-up updated", description: result.follow_up_warning });
      if (!result.follow_up_warning) setEditingId(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const res = await fetch(`/api/follow-ups/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to delete follow-up");
      }
      return res.json();
    },
    onSuccess: (result: { original_job_id?: string }) => {
      qc.invalidateQueries({ queryKey: ["follow-ups"] });
      qc.invalidateQueries({ queryKey: ["homepage"] });
      qc.invalidateQueries({ queryKey: ["me-init"] });
      qc.invalidateQueries({ queryKey: ["job-follow-up-summary"] });
      setDeleteTarget(null);
      if (result.original_job_id) setReopenedJobId(result.original_job_id);
      toast({ title: "Follow-up deleted", description: result.original_job_id ? "The original job has been reopened." : undefined });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const followUps = data?.follow_ups || [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex-1">
          <h1 className="text-3xl font-display font-bold text-foreground">Follow-Ups</h1>
          <p className="text-muted-foreground mt-1">Track jobs awaiting parts or needing return visits.</p>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        {STATUS_TABS.map((tab) => (
          <Button
            key={tab.value}
            variant={activeTab === tab.value ? "default" : "outline"}
            size="sm"
            className="gap-2"
            onClick={() => { setActiveTab(tab.value); setPage(1); }}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </Button>
        ))}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Card key={i} className="p-4 animate-pulse">
              <div className="h-5 w-48 bg-muted rounded mb-2" />
              <div className="h-4 w-64 bg-muted rounded" />
            </Card>
          ))}
        </div>
      ) : followUps.length === 0 ? (
        <Card className="p-8 text-center">
          <Package className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" />
          <h3 className="text-lg font-semibold text-muted-foreground">No follow-ups found</h3>
          <p className="text-sm text-muted-foreground/70 mt-1">
            {activeTab ? "No follow-ups with this status." : "Create a follow-up from a customer record or a job."}
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {followUps.map((fu) => (
            <FollowUpCard
              key={fu.id}
              followUp={fu}
              isAdmin={isAdmin}
              onEdit={() => setEditingId(fu.id)}
              onBookJob={() => setBookingId(fu.id)}
              onStatusChange={(updates) => updateMutation.mutate({ id: fu.id, ...updates })}
              onDelete={() => setDeleteTarget(fu)}
              updating={updateMutation.isPending || deleteMutation.isPending}
            />
          ))}
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <p className="text-sm text-muted-foreground">
            Showing {followUps.length} of {pagination.total} follow-ups
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span className="text-sm text-muted-foreground flex items-center px-2">
              Page {page} of {pagination.totalPages}
            </span>
            <Button variant="outline" size="sm" disabled={page >= pagination.totalPages} onClick={() => setPage(p => p + 1)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {editingId && (
        <EditFollowUpDialog
          followUp={followUps.find(f => f.id === editingId)!}
          open={!!editingId}
          onOpenChange={(v) => { if (!v) setEditingId(null); }}
          onSave={(updates) => updateMutation.mutate({ id: editingId, ...updates })}
          saving={updateMutation.isPending}
        />
      )}

      {bookingId && (
        <BookJobDialog
          followUp={followUps.find(f => f.id === bookingId)!}
          open={!!bookingId}
          onOpenChange={(v) => { if (!v) setBookingId(null); }}
          onBooked={(jobId) => {
            setBookingId(null);
            qc.invalidateQueries({ queryKey: ["follow-ups"] });
            qc.invalidateQueries({ queryKey: ["homepage"] });
            qc.invalidateQueries({ queryKey: ["me-init"] });
            qc.invalidateQueries({ queryKey: ["/api/jobs"] });
            toast({ title: "Job booked", description: "Follow-up job has been created and moved to Booked." });
            navigate(`/jobs/${jobId}`);
          }}
        />
      )}

      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleteMutation.isPending) setDeleteTarget(null); }}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>Delete follow-up?</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              {deleteTarget?.original_job_id && ["awaiting_parts", "requires_follow_up", "follow_up_scheduled"].includes(deleteTarget.original_job_status || "")
                ? "Deleting this follow-up will reopen the original job so it can be scheduled again."
                : "Deleting this follow-up will not change the original job or its invoice."}
              {deleteTarget?.new_job_id ? " The booked follow-up job will remain available in your job history." : ""}
            </p>
            {deleteTarget?.original_job_id && <p className="text-sm font-medium">
              Original job: {deleteTarget.original_job_ref || `Job #${deleteTarget.original_job_id.slice(0, 8)}`}
            </p>}
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleteMutation.isPending}>Keep Follow-up</Button>
              <Button variant="destructive" onClick={() => {
                if (!deleteTarget) return;
                deleteMutation.mutate({ id: deleteTarget.id });
              }} disabled={deleteMutation.isPending}>
                {deleteMutation.isPending ? "Deleting..." : "Delete Follow-up"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!reopenedJobId} onOpenChange={(open) => { if (!open) setReopenedJobId(null); }}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>Original job reopened</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">The follow-up was deleted and the original job is ready to be scheduled again.</p>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setReopenedJobId(null)}>Close</Button>
              <Button onClick={() => {
                const jobId = reopenedJobId;
                setReopenedJobId(null);
                navigate(`/jobs/${jobId}`);
              }}>
                Open Original Job
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FollowUpCard({
  followUp: fu,
  isAdmin,
  onEdit,
  onBookJob,
  onStatusChange,
  onDelete,
  updating,
}: {
  followUp: FollowUp;
  isAdmin: boolean;
  onEdit: () => void;
  onBookJob: () => void;
  onStatusChange: (updates: { status: string; expected_parts_date?: string | null }) => void;
  onDelete: () => void;
  updating: boolean;
}) {
  const hasPartsRequirement = Boolean(fu.parts_description && fu.parts_description.trim());
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expectedDate = fu.expected_parts_date ? new Date(`${fu.expected_parts_date}T00:00:00`) : null;
  const treatAsAwaitingParts = Boolean(
    expectedDate
      && hasPartsRequirement
      && fu.status === "parts_arrived"
      && expectedDate.getTime() > today.getTime(),
  );
  const effectiveStatus = treatAsAwaitingParts ? "awaiting_parts" : fu.status;
  const overdue = isOverdue(fu.expected_parts_date, effectiveStatus);
  const canBookNow = effectiveStatus === "parts_arrived" || !hasPartsRequirement;
  const statusLabel = !hasPartsRequirement && effectiveStatus === "parts_arrived"
    ? "follow-up"
    : effectiveStatus.replace(/_/g, " ");
  const statusClass = !hasPartsRequirement && effectiveStatus === "parts_arrived"
    ? "bg-indigo-100 text-indigo-700"
    : (statusColors[effectiveStatus] || "bg-slate-100 text-slate-600");

  return (
    <Card className={cn("p-4 border shadow-sm transition-colors", overdue && "border-orange-300 bg-orange-50/50")}>
      <div className="flex flex-col sm:flex-row sm:items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            {fu.original_job_id ? (
              <Link href={`/jobs/${fu.original_job_id}`} className="font-bold text-sm hover:underline text-primary flex items-center gap-1">
                {fu.original_job_ref || `Job #${fu.original_job_id.slice(0, 8)}`}
                <ExternalLink className="w-3 h-3" />
              </Link>
            ) : <span className="font-bold text-sm">Customer follow-up</span>}
            <span className={cn("px-2 py-0.5 rounded text-xs font-semibold uppercase", statusClass)}>
              {statusLabel}
            </span>
            {overdue && (
              <span className="flex items-center gap-1 text-xs font-semibold text-orange-600">
                <AlertTriangle className="w-3.5 h-3.5" /> Overdue
              </span>
            )}
          </div>

          <p className="text-sm text-foreground">
            <span className="font-medium">{fu.customer_name}</span>
            {fu.property_address && <span className="text-muted-foreground"> — {fu.property_address}{fu.property_postcode ? `, ${fu.property_postcode}` : ""}</span>}
          </p>

          {fu.parts_description && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium">Parts:</span> {fu.parts_description}
            </p>
          )}

          {fu.work_description && (
            <p className="text-sm text-muted-foreground line-clamp-2">
              <span className="font-medium">Work:</span> {fu.work_description}
            </p>
          )}

          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            {fu.expected_parts_date && (
              <span className={cn(overdue && "text-orange-600 font-semibold")}>
                Expected: {formatDate(fu.expected_parts_date)}
              </span>
            )}
            <span>Created: {formatDate(fu.created_at)}</span>
            {fu.creator_name && <span>By: {fu.creator_name}</span>}
          </div>

          {fu.new_job_id && (
            <Link href={`/jobs/${fu.new_job_id}`} className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline mt-1">
              <ArrowRight className="w-3 h-3" /> View follow-up job
            </Link>
          )}
        </div>

        {isAdmin && effectiveStatus !== "cancelled" && effectiveStatus !== "booked" && effectiveStatus !== "completed" && (
          <div className="flex gap-2 flex-wrap sm:flex-nowrap shrink-0">
            <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5" onClick={onBookJob} disabled={updating || !canBookNow}>
              <Briefcase className="w-4 h-4" /> Book Job
            </Button>
            {effectiveStatus === "awaiting_parts" && (
              <Button
                size="sm"
                variant="outline"
                className="text-emerald-600 border-emerald-200 hover:bg-emerald-50"
                onClick={() => onStatusChange({ status: "parts_arrived", expected_parts_date: null })}
                disabled={updating}
              >
                <CheckCircle2 className="w-4 h-4 mr-1" /> Parts Arrived
              </Button>
            )}
            {effectiveStatus === "parts_arrived" && hasPartsRequirement && (
              <Button
                size="sm"
                variant="outline"
                className="text-orange-700 border-orange-200 hover:bg-orange-50"
                onClick={() => {
                  const confirmed = window.confirm("Mark this follow-up as Awaiting Parts again?");
                  if (!confirmed) return;
                  onStatusChange({ status: "awaiting_parts" });
                }}
                disabled={updating}
              >
                <Clock className="w-4 h-4 mr-1" /> Revert to Awaiting Parts
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onEdit} disabled={updating}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={onDelete} disabled={updating}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete
            </Button>
          </div>
        )}
        {isAdmin && effectiveStatus === "booked" && (
          <div className="flex gap-2 flex-wrap sm:flex-nowrap shrink-0">
            {fu.new_job_id && (
              <Link href={`/jobs/${fu.new_job_id}`}>
                <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5">
                  <Briefcase className="w-4 h-4" /> View Job
                </Button>
              </Link>
            )}
            <Button size="sm" variant="outline" onClick={onEdit} disabled={updating}>Edit</Button>
            <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={onDelete} disabled={updating}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function BookJobDialog({
  followUp,
  open,
  onOpenChange,
  onBooked,
}: {
  followUp: FollowUp;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onBooked: (jobId: string) => void;
}) {
  const todayStr = new Date().toISOString().split("T")[0];
  const [scheduledDate, setScheduledDate] = useState(todayStr);
  const [scheduledTime, setScheduledTime] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [assignedTechnicianId, setAssignedTechnicianId] = useState(followUp.original_job_technician_id || "");
  const [carryForwardServices, setCarryForwardServices] = useState(true);
  const [carryForwardTimeEntries, setCarryForwardTimeEntries] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmationJobId, setConfirmationJobId] = useState<string | null>(null);
  const [sendingConfirmation, setSendingConfirmation] = useState(false);
  const [leaveConflict, setLeaveConflict] = useState<LeaveConflict | null>(null);
  const { toast } = useToast();
  const canCarryOriginal = !!followUp.original_job_id && followUp.original_job_status !== "invoiced";

  const { data: technicians = [], isLoading: loadingTechnicians, isError: technicianError, refetch: refetchTechnicians } = useQuery<Array<{ id: string; full_name: string }>>({
    queryKey: ["/api/admin/assignable-users"],
    queryFn: async () => {
      const response = await fetch("/api/admin/assignable-users");
      if (!response.ok) throw new Error("Unable to load technicians");
      return response.json();
    },
    enabled: open,
    staleTime: 60_000,
  });
  const soleTechnician = !technicianError && technicians.length === 1 ? technicians[0] : undefined;
  const technicianUnavailable = !soleTechnician && !loadingTechnicians && !technicianError && Boolean(assignedTechnicianId) && !technicians.some(tech => tech.id === assignedTechnicianId);
  const propertiesQuery = useQuery<{ properties?: Array<{ id: string; address_line1: string; postcode?: string | null }> }>({
    queryKey: ["/api/customers", followUp.customer_id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${followUp.customer_id}`);
      if (!res.ok) throw new Error("Unable to load customer properties");
      return res.json();
    },
    enabled: open && !followUp.property_id,
  });

  const finishBooking = () => {
    if (!confirmationJobId) return;
    const jobId = confirmationJobId;
    setConfirmationJobId(null);
    onBooked(jobId);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduledDate) {
      toast({ title: "Missing date", description: "Please select a date for the job.", variant: "destructive" });
      return;
    }
    if (!followUp.property_id && !propertyId) {
      toast({ title: "Missing property", description: "Select a customer property before booking.", variant: "destructive" });
      return;
    }
    if (loadingTechnicians || technicianError || technicianUnavailable) {
      toast({ title: "Technician unavailable", description: "Check the technician selection before booking.", variant: "destructive" });
      return;
    }
    setLeaveConflict(null);
    setSubmitting(true);
    try {
      const payload = {
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime || null,
        property_id: followUp.property_id || propertyId,
        assigned_technician_id: soleTechnician?.id ?? (assignedTechnicianId || null),
        carry_forward_parts: true,
        carry_forward_services: canCarryOriginal && carryForwardServices,
        carry_forward_time_entries: canCarryOriginal && carryForwardTimeEntries,
      };
      let allowJobClash = false;
      for (;;) {
        const res = await fetch(`/api/follow-ups/${followUp.id}/convert-to-job`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, allow_job_clash: allowJobClash }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({})) as
            | { error?: string; code: "TECHNICIAN_LEAVE_CONFLICT"; conflict: LeaveConflict }
            | { error?: string; code: "TECHNICIAN_JOB_CLASH"; conflict: JobClashConflict }
            | { error?: string; code?: undefined; conflict?: undefined };
          if (res.status === 409 && body.code === "TECHNICIAN_LEAVE_CONFLICT" && body.conflict) {
            setLeaveConflict(body.conflict);
            return;
          }
          if (res.status === 409 && body.code === "TECHNICIAN_JOB_CLASH" && body.conflict && !allowJobClash) {
            if (!window.confirm(`${formatJobClashConflict(body.conflict)}\n\nBook this job anyway? This will double-book the technician.`)) return;
            allowJobClash = true;
            continue;
          }
          throw new Error(body.error || "Failed to book job");
        }
        const data = await res.json();
        setConfirmationJobId(data.job_id);
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to book job";
      toast({ title: "Error", description: msg, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (nextOpen) onOpenChange(true);
      else if (confirmationJobId) {
        if (!sendingConfirmation) finishBooking();
      } else {
        onOpenChange(false);
      }
    }}>
      <DialogContent className="sm:max-w-[450px]">
        {confirmationJobId ? (
          <>
            <DialogHeader>
              <DialogTitle>Send Booking Confirmation?</DialogTitle>
            </DialogHeader>
            <BookingConfirmationPanel jobId={confirmationJobId} onDone={finishBooking} onSendingChange={setSendingConfirmation} />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Book Follow-Up Job</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4 py-2">
              <div className="rounded-lg bg-muted/50 p-3 space-y-1 text-sm">
                <p><span className="font-medium">Customer:</span> {followUp.customer_name}</p>
                {followUp.property_address && <p><span className="font-medium">Property:</span> {followUp.property_address}{followUp.property_postcode ? `, ${followUp.property_postcode}` : ""}</p>}
                {followUp.parts_description && <p><span className="font-medium">Parts:</span> {followUp.parts_description}</p>}
                {followUp.work_description && <p><span className="font-medium">Work:</span> {followUp.work_description}</p>}
              </div>
              {!followUp.property_id && (
                <div className="space-y-1.5">
                  <Label htmlFor="booking-property">Property *</Label>
                  <select id="booking-property" required value={propertyId} onChange={(e) => setPropertyId(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">
                    <option value="">Select a property</option>
                    {(propertiesQuery.data?.properties || []).map(property => <option key={property.id} value={property.id}>{property.address_line1}{property.postcode ? `, ${property.postcode}` : ""}</option>)}
                  </select>
                  {propertiesQuery.isError ? <p className="text-sm text-destructive">Unable to load customer properties.</p> : !propertiesQuery.isLoading && !propertiesQuery.data?.properties?.length ? <p className="text-sm text-muted-foreground">Add a property to the <Link className="underline" href={`/customers/${followUp.customer_id}`}>customer record</Link> before booking.</p> : null}
                </div>
              )}
              {leaveConflict && (
                <div className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <p className="font-medium">Selected technician is on leave</p>
                    <p className="mt-1 text-rose-800">{formatLeaveConflict(leaveConflict)}</p>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Scheduled Date *</Label>
                  <Input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label>Time</Label>
                  <Input type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="booking-technician">Technician</Label>
                {soleTechnician ? (
                  <Input id="booking-technician" value={soleTechnician.full_name} readOnly />
                ) : (
                  <select
                    id="booking-technician"
                    value={assignedTechnicianId}
                    onChange={(e) => setAssignedTechnicianId(e.target.value)}
                    disabled={loadingTechnicians || technicianError}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Leave unassigned</option>
                    {assignedTechnicianId && !technicians.some(tech => tech.id === assignedTechnicianId) && (
                      <option value={assignedTechnicianId} disabled>Previously assigned technician</option>
                    )}
                    {technicians.map((tech) => (
                      <option key={tech.id} value={tech.id}>{tech.full_name}</option>
                    ))}
                  </select>
                )}
                {technicianError && <p role="alert" className="text-sm text-destructive">Unable to load technicians. <button type="button" className="underline" onClick={() => void refetchTechnicians()}>Retry</button></p>}
                {technicianUnavailable && <p role="alert" className="text-sm text-destructive">The previously assigned technician is no longer available. Choose another technician or leave the job unassigned.</p>}
              </div>
              {canCarryOriginal ? <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-sm font-medium">Carry Forward to New Job</p>
                <p className="text-sm text-muted-foreground">Parts are always carried forward from the original and follow-up records.</p>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={carryForwardServices}
                    onChange={(e) => {
                      setCarryForwardServices(e.target.checked);
                    }}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  Copy services
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={carryForwardTimeEntries}
                    onChange={(e) => setCarryForwardTimeEntries(e.target.checked)}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  Copy time entries
                </label>
              </div> : <p className="text-sm text-muted-foreground">
                {followUp.original_job_id ? "Invoiced job entries will not be copied. Follow-up parts will be added to the new job." : "Follow-up parts will be added to the new job."}
              </p>}
              <div className="flex gap-3 pt-2">
                <Button type="submit" className="flex-1 gap-2" disabled={submitting || loadingTechnicians || technicianError || technicianUnavailable}>
                  <Briefcase className="w-4 h-4" />
                  {submitting ? "Booking..." : "Book Job"}
                </Button>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditFollowUpDialog({
  followUp,
  open,
  onOpenChange,
  onSave,
  saving,
}: {
  followUp: FollowUp;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSave: (updates: Record<string, string | undefined>) => void;
  saving: boolean;
}) {
  const [status, setStatus] = useState(followUp.status || "awaiting_parts");
  const [workDesc, setWorkDesc] = useState(followUp.work_description || "");
  const [partsDesc, setPartsDesc] = useState(followUp.parts_description || "");
  const [expectedDate, setExpectedDate] = useState(followUp.expected_parts_date || "");
  const [notes, setNotes] = useState(followUp.notes || "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Edit Follow-Up</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Status</Label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="awaiting_parts">Awaiting Parts</option>
              <option value="parts_arrived">Parts Arrived</option>
              <option value="booked">Booked</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label>Parts Description</Label>
            <Textarea value={partsDesc} onChange={(e) => setPartsDesc(e.target.value)} placeholder="What parts are needed?" rows={2} />
          </div>
          <div className="space-y-1.5">
            <Label>Work to Complete</Label>
            <Textarea value={workDesc} onChange={(e) => setWorkDesc(e.target.value)} placeholder="What work should be completed on return visit?" rows={2} />
          </div>
          <div className="space-y-1.5">
            <Label>Expected Parts Date</Label>
            <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any additional notes..." rows={3} />
          </div>
          <div className="flex gap-3 pt-2">
            <Button
              className="flex-1"
              onClick={() => onSave({ status, work_description: workDesc, parts_description: partsDesc, expected_parts_date: expectedDate, notes })}
              disabled={saving}
            >
              {saving ? "Saving..." : "Save Changes"}
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
