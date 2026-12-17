import { useState, lazy, Suspense } from "react";
import { useListCustomers, useCreateCustomer, customFetch } from "@workspace/api-client-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link, useLocation, useSearch } from "wouter";
import { Search, Plus, MapPin, Phone, Mail, Upload, Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import CustomerImportDialog from "@/components/customer-import";
import { PortalReportDrilldown } from "@/components/portal-report-drilldown";

const PostcodeAddressFinder = lazy(() => import("@/components/postcode-address-finder").then(m => ({ default: m.PostcodeAddressFinder })));

export default function Customers() {
  const search = useSearch();
  const metric = new URLSearchParams(search).get("portalReport");
  return metric ? <PortalReportDrilldown key={metric} metric={metric} kind="customers" /> : <CustomersContent />;
}

function CustomersContent() {
  const [search, setSearch] = useState("");
  const { data: customers, isLoading } = useListCustomers({ search: search || undefined });
  const [isAdding, setIsAdding] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [isBulkPortalEnabling, setIsBulkPortalEnabling] = useState(false);
  const [isBulkPortalExtending, setIsBulkPortalExtending] = useState(false);
  const { profile } = useAuth();
  const canImport = profile?.role === "admin" || profile?.role === "office_staff";
  const canBulkEnablePortal = profile?.role === "admin";
  const { toast } = useToast();

  const enablePortalForAll = async () => {
    const confirmed = window.confirm("Enable customer portal access for all active customers with an email address?");
    if (!confirmed) return;

    try {
      setIsBulkPortalEnabling(true);
      const result = await customFetch(`${import.meta.env.BASE_URL}api/customers/portal-invite/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }) as {
        total_customers: number;
        eligible_with_email: number;
        invited: number;
        reenabled: number;
        already_active: number;
        email_failed: number;
        failed: number;
        skipped_no_email: number;
      };

      toast({
        title: "Bulk portal update complete",
        description: `Invited ${result.invited}, re-enabled ${result.reenabled}, already active ${result.already_active}, no email ${result.skipped_no_email}, failures ${result.failed + result.email_failed}.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to enable portal access in bulk";
      toast({ title: "Bulk portal update failed", description: message, variant: "destructive" });
    } finally {
      setIsBulkPortalEnabling(false);
    }
  };

  const extendPortalInvitesForAll = async () => {
    const confirmed = window.confirm("Extend expiry for all pending portal invites by 7 days?");
    if (!confirmed) return;

    try {
      setIsBulkPortalExtending(true);
      const result = await customFetch(`${import.meta.env.BASE_URL}api/customers/portal-invite/extend-bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }) as {
        pending_total: number;
        extended: number;
        failed: number;
        invite_expires_at?: string;
      };

      toast({
        title: "Invite expiry extension complete",
        description: `Pending ${result.pending_total}, extended ${result.extended}, failed ${result.failed}${result.invite_expires_at ? `, new expiry ${new Date(result.invite_expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to extend pending invites";
      toast({ title: "Bulk invite extension failed", description: message, variant: "destructive" });
    } finally {
      setIsBulkPortalExtending(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold">Customers</h1>
          <p className="text-muted-foreground mt-1">Manage your customer database</p>
        </div>
        <div className="flex gap-2">
          {canBulkEnablePortal && (
            <Button variant="outline" onClick={enablePortalForAll} disabled={isBulkPortalEnabling}>
              {isBulkPortalEnabling ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {isBulkPortalEnabling ? "Enabling Portal..." : "Enable Portal For All"}
            </Button>
          )}
          {canBulkEnablePortal && (
            <Button variant="outline" onClick={extendPortalInvitesForAll} disabled={isBulkPortalExtending}>
              {isBulkPortalExtending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {isBulkPortalExtending ? "Extending Invites..." : "Extend Pending Invites"}
            </Button>
          )}
          {canImport && (
            <Button variant="outline" onClick={() => setShowImport(true)}>
              <Upload className="w-4 h-4 mr-2" /> Import CSV
            </Button>
          )}
          <Button onClick={() => setIsAdding(true)}>
            <Plus className="w-4 h-4 mr-2" /> Add Customer
          </Button>
        </div>
      </div>

      {canImport && <CustomerImportDialog open={showImport} onOpenChange={setShowImport} />}

      <div className="flex items-center relative max-w-md">
        <Search className="w-5 h-5 absolute left-3 text-muted-foreground" />
        <Input 
          placeholder="Search customers..." 
          className="pl-10"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {isAdding && <AddCustomerForm onClose={() => setIsAdding(false)} />}

      {isLoading ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1,2,3,4].map(i => <div key={i} className="h-40 bg-slate-100 rounded-xl animate-pulse" />)}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {customers?.map(customer => (
            <Link key={customer.id} href={`/customers/${customer.id}`}>
              <Card className="p-5 border border-border/50 shadow-sm hover:shadow-md hover:border-primary/30 transition-all h-full flex flex-col cursor-pointer">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-lg">
                    {customer.first_name[0]}{customer.last_name[0]}
                  </div>
                  <div>
                    <h3 className="font-bold text-foreground text-lg leading-tight">
                      {customer.business_name || `${customer.first_name} ${customer.last_name}`}
                    </h3>
                    {customer.business_name ? <p className="text-sm text-muted-foreground">{customer.first_name} {customer.last_name}</p> : null}
                  </div>
                </div>
                
                <div className="space-y-2 mt-auto text-sm text-muted-foreground">
                  {customer.phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4" /> {customer.phone}
                    </div>
                  )}
                  {customer.email && (
                    <div className="flex items-center gap-2 truncate">
                      <Mail className="w-4 h-4 shrink-0" /> <span className="truncate">{customer.email}</span>
                    </div>
                  )}
                  {customer.postcode && (
                    <div className="flex items-center gap-2">
                      <MapPin className="w-4 h-4" /> {customer.postcode}
                    </div>
                  )}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function AddCustomerForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const create = useCreateCustomer();
  const { register, handleSubmit, setValue } = useForm<Record<string, string>>();
  const { toast } = useToast();
  const { hasFeature } = usePlanFeatures();
  const [, navigate] = useLocation();

  const onSubmit = async (data: Record<string, unknown>) => {
    try {
      const payload = { ...data } as Record<string, unknown>;
      if (payload.latitude) payload.latitude = parseFloat(payload.latitude as string);
      if (payload.longitude) payload.longitude = parseFloat(payload.longitude as string);
      const newCustomer = await create.mutateAsync({ data: payload as { first_name: string; last_name: string } });
      qc.invalidateQueries({ queryKey: ["/api/customers"] });
      navigate(`/customers/${newCustomer.id}?addProperty=1`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save customer. Please try again.";
      toast({ title: "Failed to save customer", description: message, variant: "destructive" });
    }
  };

  return (
    <Card className="p-6 border-primary/20 shadow-lg bg-primary/5 mb-6">
      <h3 className="font-bold text-lg mb-4">Add New Customer</h3>
      <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Input placeholder="Business Name (optional)" className="md:col-span-2" {...register("business_name")} />
        <Input placeholder="First Name" required {...register("first_name")} />
        <Input placeholder="Last Name" required {...register("last_name")} />
        <Input placeholder="Email" type="email" {...register("email")} />
        <Input placeholder="Phone" {...register("phone")} />
        {hasFeature("uk_address_lookup") && (
          <div className="md:col-span-2">
            <Suspense fallback={null}>
              <PostcodeAddressFinder
                onAddressSelected={(addr) => {
                  setValue("address_line1", addr.address_line1);
                  setValue("address_line2", addr.address_line2);
                  setValue("city", addr.city);
                  setValue("county", addr.county);
                  setValue("postcode", addr.postcode);
                  setValue("latitude", String(addr.latitude ?? ""));
                  setValue("longitude", String(addr.longitude ?? ""));
                }}
              />
            </Suspense>
          </div>
        )}
        <Input placeholder="Address Line 1" className="md:col-span-2" {...register("address_line1")} />
        <Input placeholder="Address Line 2" className="md:col-span-2" {...register("address_line2")} />
        <Input placeholder="City" {...register("city")} />
        <Input placeholder="County" {...register("county")} />
        <Input placeholder="Postcode" {...register("postcode")} />
        <div className="md:col-span-2 flex justify-end gap-2 mt-2">
          <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={create.isPending}>Save Customer</Button>
        </div>
      </form>
    </Card>
  );
}
