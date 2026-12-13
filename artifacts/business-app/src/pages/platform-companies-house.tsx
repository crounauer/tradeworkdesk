import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import PlatformCompanyEnrichment from "./platform-company-enrichment";

interface Business {
  company_number: string;
  company_name: string;
  company_status: string;
  registered_address_line1: string | null;
  registered_address_line2: string | null;
  registered_town: string | null;
  registered_county: string | null;
  registered_country: string | null;
  registered_postcode: string | null;
}

interface BusinessList {
  businesses: Business[];
  total: number;
  page: number;
  pageSize: number;
}

interface BusinessDetails {
  company_number: string;
  company_name: string;
  source_data: Record<string, string>;
  imported_at: string;
}

export default function PlatformCompaniesHouse() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(timeout);
  }, [search]);

  const list = useQuery<BusinessList>({
    queryKey: ["platform-companies-house", debouncedSearch, page],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ page: String(page) });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      const response = await fetch(`/api/platform/companies-house?${params}`, { signal });
      if (!response.ok) throw new Error("Could not load Companies House records.");
      return response.json();
    },
  });

  const details = useQuery<BusinessDetails>({
    queryKey: ["platform-companies-house-detail", selected],
    enabled: selected !== null,
    queryFn: async ({ signal }) => {
      if (!selected) throw new Error("No company selected.");
      const response = await fetch(`/api/platform/companies-house/${encodeURIComponent(selected)}`, { signal });
      if (!response.ok) throw new Error("Could not load the company details.");
      return response.json();
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold">Companies House</h1>
        <p className="text-muted-foreground">
          Imported records, separate from TradeWorkDesk customers. Registered addresses may not be trading locations.
        </p>
        <p className="text-sm text-muted-foreground">These records are private and are not published in the directory.</p>
      </div>

      <PlatformCompanyEnrichment />

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          aria-label="Search Companies House records"
          placeholder="Search by company name, number, town or postcode..."
          value={search}
          maxLength={100}
          onChange={event => { setSearch(event.target.value); setPage(0); }}
          className="pl-9"
        />
      </div>

      {list.isLoading ? (
        <p className="text-muted-foreground" role="status">Loading Companies House records...</p>
      ) : list.isError ? (
        <p className="text-destructive" role="alert">Could not load Companies House records. Please try again.</p>
      ) : list.data && (
        <>
          <p className="text-sm text-muted-foreground">{list.data.total.toLocaleString("en-GB")} records found</p>
          {list.data.businesses.length === 0 ? (
            <Card><CardContent className="p-8 text-center text-muted-foreground">No records found.</CardContent></Card>
          ) : (
            <div className="space-y-2">
              {list.data.businesses.map(business => {
                const address = [
                  business.registered_address_line1, business.registered_address_line2, business.registered_town,
                  business.registered_county, business.registered_country, business.registered_postcode,
                ].filter(Boolean).join(", ");
                return (
                  <Card key={business.company_number}>
                    <CardContent className="p-0">
                      <button
                        type="button"
                        className="w-full p-4 flex items-center gap-4 text-left hover:bg-muted/50 rounded-lg"
                        onClick={() => setSelected(business.company_number)}
                      >
                        <Building2 className="w-5 h-5 text-muted-foreground shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium break-words">{business.company_name}</p>
                          <p className="text-sm text-muted-foreground">Company number: {business.company_number}</p>
                          <p className="text-sm text-muted-foreground">Registered address: {address || "Not provided"}</p>
                        </div>
                        <Badge variant="secondary">{business.company_status}</Badge>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Page {page + 1}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page === 0 || list.isFetching} onClick={() => setPage(current => current - 1)}>
                <ChevronLeft className="w-4 h-4 mr-1" />Previous
              </Button>
              <Button variant="outline" size="sm" disabled={(page + 1) * list.data.pageSize >= list.data.total || list.isFetching} onClick={() => setPage(current => current + 1)}>
                Next<ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{details.data?.company_name || "Company details"}</DialogTitle>
            <DialogDescription>Original Companies House data. Empty fields are omitted.</DialogDescription>
          </DialogHeader>
          {details.isLoading ? (
            <p className="text-muted-foreground" role="status">Loading company details...</p>
          ) : details.isError ? (
            <p className="text-destructive" role="alert">Could not load the company details. Please try again.</p>
          ) : details.data && (
            <dl className="divide-y text-sm">
              {Object.entries(details.data.source_data).filter(([, value]) => value.trim()).map(([key, value]) => (
                <div key={key} className="grid gap-1 py-2 sm:grid-cols-2 sm:gap-4">
                  <dt className="font-medium break-words">{key}</dt>
                  <dd className="text-muted-foreground break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
