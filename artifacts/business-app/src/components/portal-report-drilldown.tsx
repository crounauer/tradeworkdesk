import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const labels: Record<string, string> = {
  registered_enabled: "Registered & enabled",
  disabled_access: "Disabled access",
  pending_access_requests: "Pending access requests",
  total_active_customers: "Total active customers",
  active_7d: "Active customers (7d)",
  active_30d: "Active customers (30d)",
  visible_invoices: "Visible invoices",
  hidden_invoices: "Hidden invoices",
  customers_visible_invoices: "Customers with visible invoices",
  customers_hidden_invoices: "Customers with hidden invoices",
};

type DrilldownResponse = {
  items: Array<{ id: string; label: string; description: string; href: string }>;
};

export function PortalReportDrilldown({ metric, kind }: { metric: string; kind: "customers" | "invoices" }) {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, error } = useQuery<DrilldownResponse>({
    queryKey: ["/api/reports/customer-portal", "detail", metric],
    queryFn: async () => {
      const params = new URLSearchParams({ detail: metric });
      const response = await fetch(`${import.meta.env.BASE_URL}api/reports/customer-portal?${params}`);
      if (response.status === 403) throw new Error("You do not have permission to view these records, or invoicing is disabled.");
      if (!response.ok) throw new Error("Unable to load matching records. Please try again.");
      return response.json();
    },
    staleTime: 0,
  });
  const items = data?.items ?? [];
  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pageCount);

  return (
    <div className="space-y-6 animate-in fade-in">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-display font-bold">{kind === "customers" ? "Customers" : "Invoices"}</h1>
          <p className="text-muted-foreground mt-1">Customer portal report: {labels[metric] || "Unknown filter"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href="/reporting?tab=portal">Back to report</Link></Button>
          <Button asChild variant="outline"><Link href={`/${kind}`}>Clear filter</Link></Button>
        </div>
      </div>
      {isLoading ? <p>Loading matching records...</p> : isError ? (
        <Card className="p-6 border-rose-200 bg-rose-50/60">
          <p className="text-sm font-medium text-rose-700">{error.message}</p>
        </Card>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{items.length} matching {metric === "pending_access_requests" ? "requests" : kind}. Results may change as records are updated.</p>
          {items.length === 0 ? <p className="text-sm text-muted-foreground">No matching records.</p> : (
            <Card className="divide-y">
              {items.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((item) => (
                <Link key={item.id} href={item.href} className="block p-4 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <p className="font-medium">{item.label}</p>
                  {item.description && <p className="text-sm text-muted-foreground mt-1">{item.description}</p>}
                </Link>
              ))}
            </Card>
          )}
          {pageCount > 1 && (
            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</Button>
              <span className="text-sm">Page {currentPage} of {pageCount}</span>
              <Button variant="outline" size="sm" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
