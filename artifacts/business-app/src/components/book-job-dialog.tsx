import { useState, useEffect, lazy, Suspense } from "react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCreateCustomer, useCreateProperty, useListCustomers, useListProperties,
  getListCustomersQueryKey, getListPropertiesQueryKey,
  customFetch,
} from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, Home, Mail, AlertCircle, Briefcase, ExternalLink } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { useAutoAssign } from "@/hooks/use-auto-assign";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import { CustomerAutocomplete } from "@/components/customer-autocomplete";
import { useOffline } from "@/contexts/offline-context";
import { getCachedCustomers, getCachedProperties, getCachedJobTypes, getCachedTechnicians, useCacheJobTypes } from "@/hooks/use-offline-data";
import { createJobType } from "@/lib/create-job-type";
import { formatJobClashConflict, type JobClashConflict } from "@/lib/job-clash";
import { BookingConfirmationPanel } from "@/components/booking-confirmation-panel";

const PostcodeAddressFinder = lazy(() =>
  import("@/components/postcode-address-finder").then(m => ({ default: m.PostcodeAddressFinder }))
);

interface JobType {
  id: string;
  name: string;
  is_active: boolean;
  booking_duration_minutes?: number | null;
}

type LeaveConflict = {
  technician_id: string;
  technician_name: string | null;
  holiday_type: "technician_leave" | "technician_away" | "technician_sick";
  holiday_name: string;
  start_date: string;
  end_date: string;
  start_time?: string | null;
  end_time?: string | null;
};

type ExistingCustomerWork = {
  jobs: Array<{ id: string; job_ref?: string | null; status: string; scheduled_date?: string | null; description?: string | null }>;
  followUps: Array<{ id: string; original_job_id: string; original_job_ref?: string | null; new_job_id?: string | null; status: string; work_description?: string | null }>;
  formData: BookJobFormData;
};

function formatLeaveConflict(conflict: LeaveConflict, isWarning = false): string {
  const typeLabel = conflict.holiday_type.replace("technician_", "").replace(/_/g, " ");
  const start = new Date(`${conflict.start_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const end = new Date(`${conflict.end_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const dates = start === end ? `on ${start}` : `from ${start} to ${end}`;
  const times = conflict.start_time && conflict.end_time ? `, ${conflict.start_time.slice(0, 5)}–${conflict.end_time.slice(0, 5)}` : "";
  return `${conflict.technician_name || "Selected technician"} ${isWarning ? "has" : "is unavailable for"} ${conflict.holiday_name} (${typeLabel}) ${dates}${times}.`;
}

type BookJobFormData = {
  customer_mode: "existing" | "new";
  // Existing customer
  customer_id: string;
  property_id: string;
  // New customer
  new_business_name: string;
  new_first_name: string;
  new_last_name: string;
  new_phone: string;
  new_email: string;
  new_address_line1: string;
  new_address_line2: string;
  new_city: string;
  new_county: string;
  new_postcode: string;
  new_latitude: number | null;
  new_longitude: number | null;
  new_is_landlord: boolean;
  // Landlord job location
  new_prop_address_line1: string;
  new_prop_address_line2: string;
  new_prop_city: string;
  new_prop_county: string;
  new_prop_postcode: string;
  new_prop_latitude: number | null;
  new_prop_longitude: number | null;
  new_prop_tenant_name: string;
  new_prop_tenant_email: string;
  new_prop_tenant_phone: string;
  // Job details
  job_type_id: string;
  visit_intent: "standard" | "estimate";
  fuel_category: string;
  priority: string;
  scheduled_date: string;
  scheduled_end_date: string;
  scheduled_time: string;
  job_duration_minutes: string;
  all_day: boolean;
  assigned_technician_id: string;
  description: string;
};

function GatedAddressFinder({ onAddressSelected, initialPostcode }: {
  onAddressSelected: (addr: { address_line1: string; address_line2: string; city: string; county: string; postcode: string; latitude?: number; longitude?: number }) => void;
  initialPostcode?: string;
}) {
  const { hasFeature } = usePlanFeatures();
  if (!hasFeature("uk_address_lookup")) return null;
  return (
    <Suspense fallback={null}>
      <PostcodeAddressFinder onAddressSelected={onAddressSelected} initialPostcode={initialPostcode} />
    </Suspense>
  );
}

interface BookJobDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialDate?: string;
  initialCustomerId?: string;
  initialPropertyId?: string;
  initialCustomerAddress?: { address_line1?: string; city?: string; postcode?: string; latitude?: number | null; longitude?: number | null };
  invoiceId?: string;
  onJobCreated?: (jobId: string) => Promise<void> | void;
  onConfirmationDone?: () => void;
  initialBookingPrefill?: {
    customer_name?: string | null;
    customer_email?: string | null;
    customer_phone?: string | null;
    customer_address?: string | null;
    customer_postcode?: string | null;
    address_line1?: string | null;
    address_line2?: string | null;
    city?: string | null;
    county?: string | null;
    service_catalogue_id?: string | null;
    notes?: string | null;
    scheduled_start?: string | null;
    scheduled_end?: string | null;
    duration_minutes?: number | null;
    latitude?: number | null;
    longitude?: number | null;
  };
}

export function BookJobDialog({
  open,
  onOpenChange,
  initialDate,
  initialCustomerId,
  initialPropertyId,
  initialCustomerAddress,
  invoiceId,
  onJobCreated,
  onConfirmationDone,
  initialBookingPrefill,
}: BookJobDialogProps) {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { profile } = useAuth();
  const { autoAssign } = useAutoAssign();
  const { hasFeature } = usePlanFeatures();
  const { isOnline, queueJobCreation, getCachedData } = useOffline();

  const createCustomer = useCreateCustomer();
  const createProperty = useCreateProperty();

  const { data: onlineCustomers } = useListCustomers(undefined, {
    query: { queryKey: getListCustomersQueryKey(), enabled: isOnline },
  });
  const { data: onlineProperties } = useListProperties(undefined, {
    query: { queryKey: getListPropertiesQueryKey(), enabled: isOnline },
  });
  const { data: onlineTechnicians, isLoading: loadingTechnicians, error: techniciansError, refetch: refetchTechnicians } = useQuery<{ id: string; full_name: string; role: string }[]>({
    queryKey: ["/api/admin/assignable-users"],
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/admin/assignable-users`);
      if (!res.ok) throw new Error("Failed to load technicians. Please try again.");
      return res.json();
    },
    enabled: isOnline,
  });
  const soleTechnician = isOnline && !techniciansError && onlineTechnicians?.length === 1 ? onlineTechnicians[0] : undefined;

  const [cachedCustomers, setCachedCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [cachedProperties, setCachedProperties] = useState<Array<Record<string, unknown>>>([]);
  const [cachedTechnicians, setCachedTechnicians] = useState<Array<Record<string, unknown>>>([]);
  const [cachedJobTypesData, setCachedJobTypesData] = useState<JobType[]>([]);

  useEffect(() => {
    if (!isOnline) {
      getCachedCustomers(getCachedData).then(d => d && setCachedCustomers(d));
      getCachedProperties(getCachedData).then(d => d && setCachedProperties(d));
      getCachedTechnicians(getCachedData).then(d => d && setCachedTechnicians(d));
      getCachedJobTypes(getCachedData).then(d => d && setCachedJobTypesData(d as unknown as JobType[]));
    }
  }, [isOnline, getCachedData]);

  const customers = isOnline ? onlineCustomers : (cachedCustomers as unknown as typeof onlineCustomers);
  const properties = isOnline ? onlineProperties : (cachedProperties as unknown as typeof onlineProperties);

  const { data: onlineJobTypes = [] } = useQuery<JobType[]>({
    queryKey: ["job-types"],
    queryFn: async () => {
      const res = await fetch("/api/job-type-options");
      if (!res.ok) return [];
      return res.json();
    },
    enabled: isOnline,
  });
  useCacheJobTypes(onlineJobTypes.length > 0 ? onlineJobTypes : undefined);
  const jobTypes = isOnline ? onlineJobTypes : (cachedJobTypesData.length > 0 ? cachedJobTypesData : onlineJobTypes);

  const todayStr = new Date().toISOString().split("T")[0];

  const { register, handleSubmit, watch, reset, setValue, getValues } = useForm<BookJobFormData>({
    defaultValues: {
      customer_mode: "existing",
      visit_intent: "standard",
      priority: "medium",
      scheduled_date: initialDate || todayStr,
      job_duration_minutes: "",
      all_day: false,
      new_is_landlord: false,
    },
  });

  const customerMode = watch("customer_mode");
  const selectedCustomerId = watch("customer_id");
  const selectedJobTypeId = watch("job_type_id");
  const isLandlord = watch("new_is_landlord");
  const isAllDay = watch("all_day");
  const filteredProperties = properties?.filter(p => !selectedCustomerId || p.customer_id === selectedCustomerId);

  useEffect(() => {
    if (!selectedJobTypeId) return;
    const selectedType = jobTypes.find((t) => t.id === selectedJobTypeId);
    const selectedDuration = Number(selectedType?.booking_duration_minutes ?? 0);
    // Only auto-fill when the job type changes, not on every keystroke in the duration field.
    if (Number.isFinite(selectedDuration) && selectedDuration > 0 && !getValues("job_duration_minutes")) {
      setValue("job_duration_minutes", String(selectedDuration), { shouldDirty: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJobTypeId, jobTypes, setValue]);

  const selectedCustomer = customers?.find(c => c.id === selectedCustomerId);
  const existingCustomerEmail = selectedCustomer?.email || null;

  const isAdminOrOffice = profile?.role === "admin" || profile?.role === "office_staff" || profile?.role === "super_admin";

  // Inline "add property" state for existing-customer mode
  const [showAddProperty, setShowAddProperty] = useState(false);
  const [newPropAddress, setNewPropAddress] = useState("");
  const [newPropCity, setNewPropCity] = useState("");
  const [newPropPostcode, setNewPropPostcode] = useState("");
  const [newPropLatitude, setNewPropLatitude] = useState<number | null>(null);
  const [newPropLongitude, setNewPropLongitude] = useState<number | null>(null);
  const [newPropTenantName, setNewPropTenantName] = useState("");
  const [newPropTenantEmail, setNewPropTenantEmail] = useState("");
  const [newPropTenantPhone, setNewPropTenantPhone] = useState("");
  const [creatingProperty, setCreatingProperty] = useState(false);
  // ID to select once the new property appears in filteredProperties
  const [pendingSelectPropertyId, setPendingSelectPropertyId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [showAddJobTypeInline, setShowAddJobTypeInline] = useState(false);
  const [newJobTypeName, setNewJobTypeName] = useState("");
  const [creatingJobType, setCreatingJobType] = useState(false);
  const [confirmationState, setConfirmationState] = useState<{ jobId: string } | null>(null);
  const [leaveConflict, setLeaveConflict] = useState<LeaveConflict | null>(null);
  const [existingCustomerWork, setExistingCustomerWork] = useState<ExistingCustomerWork | null>(null);

  // Once the newly created property appears in the list, select it in the dropdown
  useEffect(() => {
    if (!pendingSelectPropertyId) return;
    const found = filteredProperties?.some(p => p.id === pendingSelectPropertyId);
    if (found) {
      setValue("property_id", pendingSelectPropertyId);
      setPendingSelectPropertyId(null);
    }
  }, [pendingSelectPropertyId, filteredProperties, setValue]);

  const handleClose = () => {
    const completedBooking = !!confirmationState;
    setConfirmationState(null);
    setExistingCustomerWork(null);
    setLeaveConflict(null);
    setShowAddProperty(false);
    setNewPropAddress("");
    setNewPropCity("");
    setNewPropPostcode("");
    setNewPropLatitude(null);
    setNewPropLongitude(null);
    setNewPropTenantName("");
    setNewPropTenantEmail("");
    setNewPropTenantPhone("");
    setPendingSelectPropertyId(null);
    setShowAddJobTypeInline(false);
    setNewJobTypeName("");
    setCreatingJobType(false);
    reset();
    onOpenChange(false);
    if (completedBooking) onConfirmationDone?.();
  };

  const createJobTypeInline = async () => {
    const name = newJobTypeName.trim();
    if (!name) {
      toast({ title: "Missing info", description: "Enter a job type name.", variant: "destructive" });
      return;
    }
    if (!isOnline) {
      toast({ title: "Offline", description: "You need to be online to add a new job type.", variant: "destructive" });
      return;
    }

    setCreatingJobType(true);
    try {
      const created = await createJobType({
        endpoint: `${import.meta.env.BASE_URL}api/admin/service-catalogue`,
        name,
      });

      await qc.invalidateQueries({ queryKey: ["job-types"] });
      setValue("job_type_id", created.id, { shouldValidate: true, shouldDirty: true });
      setShowAddJobTypeInline(false);
      setNewJobTypeName("");
      toast({ title: "Job type added", description: `${created.name || name} is now selected.` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to add job type";
      toast({ title: "Error", description: msg, variant: "destructive" });
    } finally {
      setCreatingJobType(false);
    }
  };

  // Pre-select customer (and optionally property) when initial values are provided
  useEffect(() => {
    if (open && initialCustomerId) {
      setValue("customer_id", initialCustomerId);
      setValue("customer_mode", "existing");
    }
    if (open && initialPropertyId) {
      setValue("property_id", initialPropertyId);
    }
  }, [open, initialCustomerId, initialPropertyId, setValue]);

  // Auto-open the add-property form when the dialog opens with a pre-filled
  // customer that has no properties yet. Uses directly-passed address if available
  // to avoid depending on async list queries loading in time.
  useEffect(() => {
    if (!open || !initialCustomerId || initialPropertyId) return;
    if (!properties) return;
    const customerProperties = properties.filter(p => p.customer_id === initialCustomerId);
    if (customerProperties.length === 0) {
      if (initialCustomerAddress) {
        setNewPropAddress(initialCustomerAddress.address_line1 || "");
        setNewPropCity(initialCustomerAddress.city || "");
        setNewPropPostcode(initialCustomerAddress.postcode || "");
        setNewPropLatitude(initialCustomerAddress.latitude ?? null);
        setNewPropLongitude(initialCustomerAddress.longitude ?? null);
      } else {
        const cust = customers?.find(c => c.id === initialCustomerId);
        if (cust) {
          setNewPropAddress((cust as any).address_line1 || "");
          setNewPropCity((cust as any).city || "");
          setNewPropPostcode((cust as any).postcode || "");
          setNewPropLatitude((cust as any).latitude ?? null);
          setNewPropLongitude((cust as any).longitude ?? null);
        }
      }
      setShowAddProperty(true);
    }
  }, [open, initialCustomerId, initialPropertyId, initialCustomerAddress, properties, customers]);

  useEffect(() => {
    if (!open || !initialBookingPrefill || initialCustomerId) return;

    const splitName = (fullName: string) => {
      const parts = fullName.trim().split(/\s+/).filter(Boolean);
      if (parts.length <= 1) {
        return { firstName: parts[0] || "", lastName: "" };
      }
      return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
    };

    const { firstName, lastName } = splitName(initialBookingPrefill.customer_name || "");
    const parseAddress = (addressRaw: string) => {
      const parts = addressRaw.split(",").map((part) => part.trim()).filter(Boolean);
      if (parts.length === 0) return { line1: "", line2: "", city: "" };
      if (parts.length === 1) return { line1: parts[0], line2: "", city: "" };
      if (parts.length === 2) return { line1: parts[0], line2: "", city: parts[1] };
      return {
        line1: parts[0],
        line2: parts.slice(1, -1).join(", "),
        city: parts[parts.length - 1],
      };
    };
    const cleanNotes = String(initialBookingPrefill.notes || "").replace(/\n?\[BOOKING_GEO\][^\n]+/g, "").trim();
    const scheduled = initialBookingPrefill.scheduled_start ? new Date(initialBookingPrefill.scheduled_start) : null;
    const scheduledEnd = initialBookingPrefill.scheduled_end ? new Date(initialBookingPrefill.scheduled_end) : null;
    const dateStr = scheduled && !Number.isNaN(scheduled.getTime())
      ? `${scheduled.getFullYear()}-${String(scheduled.getMonth() + 1).padStart(2, "0")}-${String(scheduled.getDate()).padStart(2, "0")}`
      : undefined;
    const timeStr = scheduled && !Number.isNaN(scheduled.getTime())
      ? `${String(scheduled.getHours()).padStart(2, "0")}:${String(scheduled.getMinutes()).padStart(2, "0")}`
      : undefined;
    const providedDuration = Number(initialBookingPrefill.duration_minutes ?? 0);
    const derivedDuration = (scheduled && scheduledEnd && !Number.isNaN(scheduled.getTime()) && !Number.isNaN(scheduledEnd.getTime()))
      ? Math.round((scheduledEnd.getTime() - scheduled.getTime()) / 60000)
      : 0;
    const durationMinutes = Number.isFinite(providedDuration) && providedDuration > 0
      ? providedDuration
      : (Number.isFinite(derivedDuration) && derivedDuration > 0 ? derivedDuration : 0);
    const parsedAddress = parseAddress(initialBookingPrefill.customer_address || "");

    setValue("customer_mode", "new");
    setValue("new_first_name", firstName);
    setValue("new_last_name", lastName);
    setValue("new_email", initialBookingPrefill.customer_email || "");
    setValue("new_phone", initialBookingPrefill.customer_phone || "");
    setValue("new_address_line1", initialBookingPrefill.address_line1 || parsedAddress.line1 || initialBookingPrefill.customer_address || "");
    setValue("new_address_line2", initialBookingPrefill.address_line2 ?? parsedAddress.line2 ?? "");
    setValue("new_city", initialBookingPrefill.city ?? parsedAddress.city ?? "");
    setValue("new_county", initialBookingPrefill.county || "");
    setValue("new_postcode", initialBookingPrefill.customer_postcode || "");
    setValue("new_latitude", initialBookingPrefill.latitude ?? null);
    setValue("new_longitude", initialBookingPrefill.longitude ?? null);
    if (initialBookingPrefill.service_catalogue_id) {
      setValue("job_type_id", initialBookingPrefill.service_catalogue_id);
    }
    if (cleanNotes) setValue("description", cleanNotes);
    if (dateStr) setValue("scheduled_date", dateStr);
    if (timeStr) setValue("scheduled_time", timeStr);
    if (durationMinutes > 0) setValue("job_duration_minutes", String(durationMinutes));
  }, [open, initialBookingPrefill, initialCustomerId, setValue]);

  const prefillPropertyFromCustomer = () => {
    if (selectedCustomer) {
      setNewPropAddress((selectedCustomer as any).address_line1 || "");
      setNewPropCity((selectedCustomer as any).city || "");
      setNewPropPostcode((selectedCustomer as any).postcode || "");
      setNewPropLatitude((selectedCustomer as any).latitude ?? null);
      setNewPropLongitude((selectedCustomer as any).longitude ?? null);
    }
    setShowAddProperty(true);
  };

  const handleCreateProperty = async () => {
    if (!selectedCustomerId || !newPropAddress.trim() || !newPropPostcode.trim()) {
      toast({ title: "Missing info", description: "Address and postcode are required.", variant: "destructive" });
      return;
    }
    setCreatingProperty(true);
    try {
      const propRes = await createProperty.mutateAsync({
        data: {
          customer_id: selectedCustomerId,
          address_line1: newPropAddress.trim(),
          city: newPropCity.trim() || undefined,
          postcode: newPropPostcode.trim(),
          latitude: newPropLatitude ?? undefined,
          longitude: newPropLongitude ?? undefined,
          tenant_name: newPropTenantName.trim() || undefined,
          tenant_email: newPropTenantEmail.trim() || undefined,
          tenant_phone: newPropTenantPhone.trim() || undefined,
        },
      });
      const newId = (propRes as { id: string }).id;
      // Add to cache immediately so the <option> renders before we try to select it
      qc.setQueryData(getListPropertiesQueryKey(), (old: typeof onlineProperties) =>
        Array.isArray(old) ? [...old, propRes] : [propRes]
      );
      qc.invalidateQueries({ queryKey: getListPropertiesQueryKey() });
      // Use pending state — the useEffect will setValue once the option is in the DOM
      setPendingSelectPropertyId(newId);
      setShowAddProperty(false);
      setNewPropAddress("");
      setNewPropCity("");
      setNewPropPostcode("");
      setNewPropLatitude(null);
      setNewPropLongitude(null);
      setNewPropTenantName("");
      setNewPropTenantEmail("");
      setNewPropTenantPhone("");
      toast({ title: "Property added", description: "Property created and selected." });
    } catch {
      toast({ title: "Error", description: "Failed to create property.", variant: "destructive" });
    } finally {
      setCreatingProperty(false);
    }
  };

  const onSubmit = async (data: BookJobFormData, skipExistingCheck = false) => {
    if (!skipExistingCheck && data.customer_mode === "existing" && data.customer_id && isOnline) {
      setSubmitting(true);
      try {
        const [jobsResponse, followUpsResponse] = await Promise.all([
          fetch(`${import.meta.env.BASE_URL}api/jobs?customer_id=${encodeURIComponent(data.customer_id)}&limit=100`, { credentials: "include" }),
          fetch(`${import.meta.env.BASE_URL}api/follow-ups?customer_id=${encodeURIComponent(data.customer_id)}&limit=100`, { credentials: "include" }),
        ]);
        if (!jobsResponse.ok || !followUpsResponse.ok) throw new Error("Could not check existing customer work");
        const jobsPayload = await jobsResponse.json() as { jobs?: ExistingCustomerWork["jobs"] };
        const followUpsPayload = await followUpsResponse.json() as { follow_ups?: ExistingCustomerWork["followUps"] };
        const openJobs = (jobsPayload.jobs || []).filter((job) => !["completed", "invoiced", "cancelled"].includes(job.status));
        const activeFollowUps = (followUpsPayload.follow_ups || []).filter((followUp) => !["completed", "cancelled"].includes(followUp.status));
        if (openJobs.length > 0 || activeFollowUps.length > 0) {
          setExistingCustomerWork({ jobs: openJobs, followUps: activeFollowUps, formData: data });
          return;
        }
      } catch (error) {
        toast({ title: "Existing work check failed", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
        return;
      } finally {
        setSubmitting(false);
      }
    }

    setSubmitting(true);
    setLeaveConflict(null);
    try {
      let customerId = data.customer_id;
      let propertyId = data.property_id;

      if (data.customer_mode === "new") {
        if (!data.new_first_name || !data.new_last_name) {
          toast({ title: "Missing info", description: "Please enter the customer's name.", variant: "destructive" });
          setSubmitting(false);
          return;
        }
        if (!data.new_address_line1 || !data.new_postcode) {
          toast({ title: "Missing info", description: "Please enter the customer's address.", variant: "destructive" });
          setSubmitting(false);
          return;
        }
        if (data.new_is_landlord && (!data.new_prop_address_line1 || !data.new_prop_postcode)) {
          toast({ title: "Missing info", description: "Please enter the job location address.", variant: "destructive" });
          setSubmitting(false);
          return;
        }

        const trimmedEmail = data.new_email?.trim() || undefined;
        const custRes = await createCustomer.mutateAsync({
          data: {
            business_name: data.new_business_name?.trim() || undefined,
            first_name: data.new_first_name.trim(),
            last_name: data.new_last_name.trim(),
            phone: data.new_phone?.trim() || undefined,
            email: trimmedEmail,
            address_line1: data.new_address_line1.trim(),
            address_line2: data.new_address_line2?.trim() || undefined,
            city: data.new_city?.trim() || undefined,
            county: data.new_county?.trim() || undefined,
            postcode: data.new_postcode.trim(),
            latitude: data.new_latitude ?? undefined,
            longitude: data.new_longitude ?? undefined,
          },
        });
        customerId = (custRes as { id: string }).id;

        const propAddress = data.new_is_landlord ? {
          address_line1: data.new_prop_address_line1.trim(),
          address_line2: data.new_prop_address_line2?.trim() || undefined,
          city: data.new_prop_city?.trim() || undefined,
          county: data.new_prop_county?.trim() || undefined,
          postcode: data.new_prop_postcode.trim(),
          latitude: data.new_prop_latitude ?? undefined,
          longitude: data.new_prop_longitude ?? undefined,
          tenant_name: data.new_prop_tenant_name?.trim() || undefined,
          tenant_email: data.new_prop_tenant_email?.trim() || undefined,
          tenant_phone: data.new_prop_tenant_phone?.trim() || undefined,
        } : {
          address_line1: data.new_address_line1.trim(),
          address_line2: data.new_address_line2?.trim() || undefined,
          city: data.new_city?.trim() || undefined,
          county: data.new_county?.trim() || undefined,
          postcode: data.new_postcode.trim(),
          latitude: data.new_latitude ?? undefined,
          longitude: data.new_longitude ?? undefined,
        };

        const propRes = await createProperty.mutateAsync({
          data: { customer_id: customerId, ...propAddress },
        });
        propertyId = (propRes as { id: string }).id;
      }

      if (!customerId || !propertyId) {
        toast({ title: "Missing info", description: "Please select a customer and property.", variant: "destructive" });
        setSubmitting(false);
        return;
      }

      const selectedType = jobTypes.find((t) => t.id === data.job_type_id);
      if (!selectedType) {
        toast({ title: "Missing info", description: "Please select a job type.", variant: "destructive" });
        setSubmitting(false);
        return;
      }
      const durationInput = String(data.job_duration_minutes || "").trim();
      const parsedDuration = durationInput ? Number(durationInput) : NaN;
      const selectedTypeDuration = Number(selectedType.booking_duration_minutes ?? 0);
      const fallbackDuration = Number.isFinite(selectedTypeDuration) && selectedTypeDuration > 0
        ? selectedTypeDuration
        : NaN;
      const resolvedDuration = Number.isFinite(parsedDuration) && parsedDuration > 0
        ? parsedDuration
        : fallbackDuration;
      if (!data.all_day && (!Number.isFinite(resolvedDuration) || resolvedDuration <= 0)) {
        toast({ title: "Missing info", description: "Please enter a valid job duration in minutes.", variant: "destructive" });
        setSubmitting(false);
        return;
      }
      const estimatedDuration = Number.isFinite(resolvedDuration) && resolvedDuration > 0
        ? Math.round(resolvedDuration)
        : undefined;
      const technicianId = soleTechnician?.id ?? (!isOnline && autoAssign && profile?.id
        ? profile.id
        : (isAdminOrOffice ? data.assigned_technician_id || undefined : undefined));

      const jobPayload = {
        customer_id: customerId,
        property_id: propertyId,
        job_type: "service",
        service_catalogue_id: selectedType.id,
        visit_intent: data.visit_intent,
        fuel_category: data.fuel_category || undefined,
        priority: (data.priority || "medium") as "low" | "medium" | "high" | "urgent",
        scheduled_date: data.scheduled_date,
        scheduled_end_date: data.scheduled_end_date || undefined,
        scheduled_time: data.scheduled_time || undefined,
        estimated_duration: data.all_day ? undefined : estimatedDuration,
        all_day: data.all_day,
        description: data.description || undefined,
        assigned_technician_id: technicianId,
      };

      if (!isOnline) {
        await queueJobCreation(jobPayload);
        toast({ title: "Job saved offline", description: "It will sync automatically when you're back online." });
        handleClose();
        return;
      }

      let allowLeaveClash = false;
      let allowJobClash = false;
      let jobRes: { id: string };
      for (;;) {
        try {
          jobRes = await customFetch<{ id: string }>(`${import.meta.env.BASE_URL}api/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...jobPayload, allow_leave_clash: allowLeaveClash, allow_job_clash: allowJobClash }),
          });
          break;
        } catch (error) {
          type ClashResponse =
            | { code: "TECHNICIAN_LEAVE_CONFLICT"; conflict: LeaveConflict; can_book_anyway?: boolean }
            | { code: "TECHNICIAN_JOB_CLASH"; conflict: JobClashConflict };
          const responseError = error as { status?: number; data?: ClashResponse };
          const clash = responseError?.status === 409 ? responseError.data : null;
          if (!clash?.conflict) throw error;
          if (data.customer_mode === "new") {
            setValue("customer_mode", "existing");
            setValue("customer_id", customerId);
            setValue("property_id", propertyId);
            void qc.invalidateQueries({ queryKey: getListCustomersQueryKey() });
            void qc.invalidateQueries({ queryKey: getListPropertiesQueryKey() });
          }
          if (clash.code === "TECHNICIAN_LEAVE_CONFLICT" && clash.can_book_anyway && !allowLeaveClash) {
            if (!window.confirm(`${formatLeaveConflict(clash.conflict, true)} This job overlaps the leave.\n\nBook this job anyway?`)) return;
            allowLeaveClash = true;
          } else if (clash.code === "TECHNICIAN_JOB_CLASH" && !allowJobClash) {
            if (!window.confirm(`${formatJobClashConflict(clash.conflict)}\n\nBook this job anyway? This will double-book the technician.`)) return;
            allowJobClash = true;
          } else {
            throw error;
          }
        }
      }

      qc.invalidateQueries({ queryKey: ["/api/dashboard"] });
      qc.invalidateQueries({ queryKey: ["/api/jobs"] });
      qc.invalidateQueries({ queryKey: ["/api/calendar"] });
      qc.invalidateQueries({ queryKey: ["/api/customers"] });
      qc.invalidateQueries({ queryKey: ["/api/properties"] });
      qc.invalidateQueries({ queryKey: ["homepage"] });
      qc.invalidateQueries({ queryKey: ["me-init"] });
      qc.invalidateQueries({ queryKey: ["customer-jobs"] });

      toast({ title: "Job booked", description: data.customer_mode === "new" ? "Customer, property and job created successfully." : "Job created successfully." });

      const createdJobId = jobRes.id;

      if (onJobCreated) {
        await onJobCreated(createdJobId);
      }

      // Link the source invoice/quote to the new job if one was provided
      if (invoiceId) {
        try {
          await fetch(`${import.meta.env.BASE_URL}api/invoices/${invoiceId}/link-job`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ job_id: createdJobId }),
            credentials: "include",
          });
          qc.invalidateQueries({ queryKey: ["/api/invoices"] });
        } catch {
          // Non-fatal — job was created successfully, link is best-effort
        }
      }

      setConfirmationState({ jobId: createdJobId });
    } catch (err) {
      const conflict = (err as { data?: { code?: string; conflict?: LeaveConflict | JobClashConflict } })?.data;
      if (conflict?.code === "TECHNICIAN_LEAVE_CONFLICT" && conflict.conflict) {
        setLeaveConflict(conflict.conflict as LeaveConflict);
        return;
      }
      if (conflict?.code === "TECHNICIAN_JOB_CLASH" && conflict.conflict) {
        toast({
          title: "Scheduling conflict",
          description: formatJobClashConflict(conflict.conflict as JobClashConflict),
          variant: "destructive",
        });
        return;
      }
      const message = err instanceof Error ? err.message : "Something went wrong. Please try again.";
      toast({ title: "Error", description: message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (data: BookJobFormData) => onSubmit(data);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); else onOpenChange(v); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        {existingCustomerWork ? (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl">Existing Customer Work</DialogTitle>
              <DialogDescription>This customer already has open work. Open an existing item or confirm that this is a separate job.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              {existingCustomerWork.jobs.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Open Jobs</p>
                  {existingCustomerWork.jobs.map((job) => (
                    <button key={job.id} type="button" className="flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-muted/50" onClick={() => { handleClose(); navigate(`/jobs/${job.id}`); }}>
                      <span>
                        <span className="block text-sm font-medium">{job.job_ref || `Job #${job.id.slice(0, 8)}`}</span>
                        <span className="block text-xs text-muted-foreground capitalize">{job.status.replace(/_/g, " ")}{job.scheduled_date ? ` · ${new Date(`${job.scheduled_date}T00:00:00`).toLocaleDateString("en-GB")}` : ""}</span>
                      </span>
                      <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              )}
              {existingCustomerWork.followUps.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Follow-Ups</p>
                  {existingCustomerWork.followUps.map((followUp) => (
                    <button key={followUp.id} type="button" className="flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-muted/50" onClick={() => { handleClose(); navigate(followUp.new_job_id ? `/jobs/${followUp.new_job_id}` : `/follow-ups?open=${encodeURIComponent(followUp.id)}`); }}>
                      <span>
                        <span className="block text-sm font-medium">{followUp.original_job_ref || `Job #${followUp.original_job_id.slice(0, 8)}`}</span>
                        <span className="block text-xs text-muted-foreground capitalize">Follow-up · {followUp.status.replace(/_/g, " ")}</span>
                      </span>
                      <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-3 pt-2">
                <Button type="button" className="flex-1 gap-2" onClick={() => {
                  const pendingData = existingCustomerWork.formData;
                  setExistingCustomerWork(null);
                  void onSubmit(pendingData, true);
                }}>
                  <Briefcase className="h-4 w-4" /> Create New Job Anyway
                </Button>
                <Button type="button" variant="outline" onClick={() => setExistingCustomerWork(null)}>Back</Button>
              </div>
            </div>
          </>
        ) : confirmationState ? (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl">Send Booking Confirmation?</DialogTitle>
              <DialogDescription>
                Choose whether to send the customer their new booking details.
              </DialogDescription>
            </DialogHeader>
            <BookingConfirmationPanel jobId={confirmationState.jobId} onDone={handleClose} />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl">Book Job</DialogTitle>
              <DialogDescription>
                Create a new job by selecting customer, property, schedule, and assignment details.
              </DialogDescription>
            </DialogHeader>

            {!isOnline && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-xs font-medium">
                Offline — job will sync automatically when back online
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

            <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-5">
              {/* Customer / New Customer tabs */}
              <div className="flex gap-2 bg-muted rounded-lg p-1">
                <button
                  type="button"
                  className={`flex-1 text-sm font-medium py-2 rounded-md transition-all ${customerMode === "existing" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  onClick={() => setValue("customer_mode", "existing")}
                >
                  Existing Customer
                </button>
                <button
                  type="button"
                  className={`flex-1 text-sm font-medium py-2 rounded-md transition-all ${customerMode === "new" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  onClick={() => setValue("customer_mode", "new")}
                >
                  New Customer
                </button>
              </div>

              {customerMode === "existing" ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <CustomerAutocomplete
                      customers={customers || []}
                      selectedId={selectedCustomerId}
                      onSelect={(id) => {
                        setValue("customer_id", id);
                        setValue("property_id", "");
                        const cust = customers?.find(c => c.id === id);
                        const custProperties = properties?.filter(p => p.customer_id === id) ?? [];
                        if (cust && custProperties.length === 0 && (cust as any).address_line1) {
                          setNewPropAddress((cust as any).address_line1 || "");
                          setNewPropCity((cust as any).city || "");
                          setNewPropPostcode((cust as any).postcode || "");
                          setShowAddProperty(true);
                        } else {
                          setShowAddProperty(false);
                        }
                      }}
                    />
                    <div className="space-y-1.5">
                      <Label>Property *</Label>
                      <div className="flex gap-2">
                        <select
                          className="flex-1 border border-border rounded-lg px-3 py-2 text-sm bg-background"
                          required
                          {...register("property_id")}
                        >
                          <option value="">Select property...</option>
                          {filteredProperties?.map(p => (
                            <option key={p.id} value={p.id}>{p.address_line1}, {p.postcode}</option>
                          ))}
                        </select>
                        {selectedCustomerId && (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="shrink-0"
                            title="Add new property"
                            onClick={prefillPropertyFromCustomer}
                          >
                            <Plus className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                      {selectedCustomerId && filteredProperties?.length === 0 && !showAddProperty && (
                        <p className="text-xs text-amber-600">No properties yet. Click + to add one.</p>
                      )}
                    </div>
                  </div>
                  {selectedCustomerId && showAddProperty && (
                    <div className="border border-primary/20 rounded-lg p-4 bg-background space-y-3">
                      <h4 className="text-sm font-semibold flex items-center gap-2">
                        <Home className="w-4 h-4" /> Add Property
                        {(selectedCustomer as any)?.address_line1 && (
                          <span className="text-xs font-normal text-muted-foreground ml-1">(pre-filled from customer)</span>
                        )}
                      </h4>
                      <GatedAddressFinder
                        initialPostcode={newPropPostcode}
                        onAddressSelected={(addr) => {
                          setNewPropAddress(addr.address_line1);
                          setNewPropCity(addr.city);
                          setNewPropPostcode(addr.postcode);
                          setNewPropLatitude(addr.latitude ?? null);
                          setNewPropLongitude(addr.longitude ?? null);
                        }}
                      />
                      <div className="space-y-1.5">
                        <Label>Address *</Label>
                        <Input value={newPropAddress} onChange={e => setNewPropAddress(e.target.value)} placeholder="123 High Street" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label>Town / City</Label>
                          <Input value={newPropCity} onChange={e => setNewPropCity(e.target.value)} placeholder="Manchester" />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Postcode *</Label>
                          <Input value={newPropPostcode} onChange={e => setNewPropPostcode(e.target.value)} placeholder="M1 1AA" />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Tenant / Occupant Name</Label>
                          <Input value={newPropTenantName} onChange={e => setNewPropTenantName(e.target.value)} placeholder="Optional" />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Tenant Email</Label>
                          <Input type="email" value={newPropTenantEmail} onChange={e => setNewPropTenantEmail(e.target.value)} placeholder="tenant@example.com" />
                        </div>
                        <div className="sm:col-span-2 space-y-1.5">
                          <Label>Tenant Phone</Label>
                          <Input type="tel" value={newPropTenantPhone} onChange={e => setNewPropTenantPhone(e.target.value)} placeholder="Phone or mobile number" />
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleCreateProperty}
                          disabled={creatingProperty || !newPropAddress.trim() || !newPropPostcode.trim()}
                        >
                          {creatingProperty ? "Creating..." : "Create Property"}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddProperty(false)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                  {selectedCustomerId && (
                    <div className="flex items-center gap-2 text-sm px-1">
                      <Mail className="w-4 h-4 text-muted-foreground" />
                      {existingCustomerEmail ? (
                        <span className="text-muted-foreground">{existingCustomerEmail}</span>
                      ) : (
                        <span className="text-muted-foreground/60 italic">No email on file</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Business Name</Label>
                    <Input {...register("new_business_name")} placeholder="Acme Heating Ltd" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>First Name *</Label>
                      <Input {...register("new_first_name")} placeholder="John" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Last Name *</Label>
                      <Input {...register("new_last_name")} placeholder="Smith" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Phone</Label>
                      <Input {...register("new_phone")} placeholder="07700 900000" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Email</Label>
                      <Input {...register("new_email")} placeholder="john@example.com" type="email" />
                    </div>
                  </div>
                  <div className="border-t pt-4 space-y-4">
                    <p className="text-sm font-medium text-muted-foreground">Customer Address</p>
                    <GatedAddressFinder
                      onAddressSelected={(addr) => {
                        setValue("new_address_line1", addr.address_line1);
                        setValue("new_address_line2", addr.address_line2);
                        setValue("new_city", addr.city);
                        setValue("new_county", addr.county);
                        setValue("new_postcode", addr.postcode);
                        if (addr.latitude && addr.longitude) {
                          setValue("new_latitude", addr.latitude);
                          setValue("new_longitude", addr.longitude);
                        }
                      }}
                    />
                    <div className="space-y-1.5">
                      <Label>Address *</Label>
                      <Input {...register("new_address_line1")} placeholder="123 High Street" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Address Line 2</Label>
                      <Input {...register("new_address_line2")} placeholder="Flat 2, etc." />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Town / City *</Label>
                        <Input {...register("new_city")} placeholder="Manchester" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>County</Label>
                        <Input {...register("new_county")} placeholder="Greater Manchester" />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Postcode *</Label>
                        <Input {...register("new_postcode")} placeholder="M1 1AA" />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm cursor-pointer select-none pt-1">
                      <input type="checkbox" className="rounded border-border" {...register("new_is_landlord")} />
                      <span className="text-muted-foreground">Landlord — job is at a different address</span>
                    </label>
                  </div>
                  {isLandlord && (
                    <div className="border border-primary/20 rounded-lg p-4 bg-background space-y-3">
                      <p className="text-sm font-semibold">Job Location</p>
                      <GatedAddressFinder
                        onAddressSelected={(addr) => {
                          setValue("new_prop_address_line1", addr.address_line1);
                          setValue("new_prop_address_line2", addr.address_line2);
                          setValue("new_prop_city", addr.city);
                          setValue("new_prop_county", addr.county);
                          setValue("new_prop_postcode", addr.postcode);
                          if (addr.latitude && addr.longitude) {
                            setValue("new_prop_latitude", addr.latitude);
                            setValue("new_prop_longitude", addr.longitude);
                          }
                        }}
                      />
                      <div className="space-y-1.5">
                        <Label>Address *</Label>
                        <Input {...register("new_prop_address_line1")} placeholder="123 High Street" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Address Line 2</Label>
                        <Input {...register("new_prop_address_line2")} placeholder="Flat 2, etc." />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label>Town / City *</Label>
                          <Input {...register("new_prop_city")} placeholder="Manchester" />
                        </div>
                        <div className="space-y-1.5">
                          <Label>County</Label>
                          <Input {...register("new_prop_county")} placeholder="Greater Manchester" />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Postcode *</Label>
                        <Input {...register("new_prop_postcode")} placeholder="M1 1AA" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label>Tenant / Occupant Name</Label>
                          <Input {...register("new_prop_tenant_name")} placeholder="Optional" />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Tenant Email</Label>
                          <Input type="email" {...register("new_prop_tenant_email")} placeholder="tenant@example.com" />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Tenant Phone</Label>
                        <Input type="tel" {...register("new_prop_tenant_phone")} placeholder="Phone or mobile number" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Job details */}
              <div className="border-t pt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Job Type *</Label>
                    <p className="text-xs text-muted-foreground">Choose a type like “Estimate Visit” if this booking is for a quote.</p>
                    <select
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background"
                      required
                      {...register("job_type_id")}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (value === "__add_new__") {
                          setValue("job_type_id", "", { shouldValidate: true, shouldDirty: true });
                          setShowAddJobTypeInline(true);
                          return;
                        }
                        setShowAddJobTypeInline(false);
                        setNewJobTypeName("");
                        setValue("job_type_id", value, { shouldValidate: true, shouldDirty: true });
                        const selectedType = jobTypes.find((t) => t.id === value);
                        const selectedDuration = Number(selectedType?.booking_duration_minutes ?? 0);
                        if (Number.isFinite(selectedDuration) && selectedDuration > 0) {
                          setValue("job_duration_minutes", String(selectedDuration), { shouldValidate: true, shouldDirty: true });
                        }
                      }}
                    >
                      <option value="">Select type...</option>
                      {jobTypes.map(t => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                      {isAdminOrOffice && isOnline && (
                        <option value="__add_new__">+ Add new job type...</option>
                      )}
                    </select>
                    {showAddJobTypeInline && (
                      <div className="mt-2 p-3 border border-border rounded-lg bg-slate-50/60 space-y-2">
                        <Label className="text-xs">New Job Type Name</Label>
                        <div className="flex items-center gap-2">
                          <Input
                            value={newJobTypeName}
                            onChange={(e) => setNewJobTypeName(e.target.value)}
                            placeholder="e.g. System flush"
                          />
                          <Button type="button" size="sm" onClick={createJobTypeInline} disabled={creatingJobType || !newJobTypeName.trim()}>
                            {creatingJobType ? "Adding..." : "Add"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setShowAddJobTypeInline(false);
                              setNewJobTypeName("");
                            }}
                            disabled={creatingJobType}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Visit Intent</Label>
                    <select className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background" {...register("visit_intent")}> 
                      <option value="standard">Standard Job Visit</option>
                      <option value="estimate">Estimate / Quote Visit</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Priority</Label>
                    <select className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background" {...register("priority")}>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Forms Required</Label>
                  <select className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background" {...register("fuel_category")}>
                    <option value="">Select...</option>
                    <option value="gas">Gas</option>
                    <option value="oil">Oil</option>
                    <option value="heat_pump">Heat Pump</option>
                    <option value="general">Plumbing</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Start Date *</Label>
                    <Input type="date" required {...register("scheduled_date")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>End Date <span className="text-xs text-muted-foreground">(multi-day only)</span></Label>
                    <Input type="date" {...register("scheduled_end_date")} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Time</Label>
                    <Input type="time" {...register("scheduled_time")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Job Duration (minutes)</Label>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      placeholder="e.g. 60"
                      {...register("job_duration_minutes")}
                      disabled={isAllDay}
                    />
                    {selectedJobTypeId && (
                      <p className="text-xs text-muted-foreground">
                        {(() => {
                          const selectedType = jobTypes.find((t) => t.id === selectedJobTypeId);
                          const selectedDuration = Number(selectedType?.booking_duration_minutes ?? 0);
                          if (Number.isFinite(selectedDuration) && selectedDuration > 0) {
                            return `Default from job type: ${selectedDuration} min (editable)`;
                          }
                          return "No default duration on this job type - set one manually.";
                        })()}
                      </p>
                    )}
                  </div>
                  {isAdminOrOffice && (isOnline || !autoAssign) && (
                    <div className="space-y-1.5">
                      <Label>Assign Technician</Label>
                      {soleTechnician ? (
                        <Input value={soleTechnician.full_name} readOnly aria-label="Assign Technician" />
                      ) : (
                        <select className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background" disabled={isOnline && (loadingTechnicians || Boolean(techniciansError))} {...register("assigned_technician_id")}>
                          <option value="">Unassigned</option>
                          {onlineTechnicians?.map(t => (
                            <option key={t.id} value={t.id}>{t.full_name}{t.role === "admin" ? " (Admin)" : ""}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                  {isOnline && techniciansError && <p role="alert" className="text-sm text-destructive">{techniciansError.message} <button type="button" className="underline" onClick={() => void refetchTechnicians()}>Retry</button></p>}
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    className="rounded border-border"
                    {...register("all_day")}
                  />
                  <span className="text-muted-foreground">All day (08:00–17:00)</span>
                </label>
                <div className="space-y-1.5">
                  <Label>Notes</Label>
                  <textarea
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background min-h-[60px]"
                    placeholder="Any details about the job..."
                    {...register("description")}
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <Button type="submit" disabled={submitting || (isOnline && (loadingTechnicians || Boolean(techniciansError)))} className="flex-1">
                  {submitting ? "Booking..." : "Book Job"}
                </Button>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
