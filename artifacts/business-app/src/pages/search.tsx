import { useEffect, useState } from "react";
import { globalSearch } from "@workspace/api-client-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Link } from "wouter";
import { Search as SearchIcon, Users, Home, Briefcase, Wrench } from "lucide-react";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import { UpgradePrompt } from "@/components/upgrade-prompt";

function SearchContent() {
  const [query, setQuery] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get("q") || "";
    setQuery(initialQuery);
  }, []);

  const { data: pages, isLoading, isError, isFetchNextPageError, isFetchingNextPage, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["/api/search", query],
    queryFn: ({ pageParam, signal }) => globalSearch({ q: query, customer_offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => lastPage.customers_has_more
      ? allPages.reduce((count, page) => count + (page.customers?.length || 0), 0)
      : undefined,
    enabled: query.trim().length >= 2,
  });
  const data = pages?.pages[0];
  const customers = pages?.pages.flatMap((page) => page.customers || []) || [];

  const totalResults =
    customers.length +
    (data?.properties?.length || 0) +
    (data?.appliances?.length || 0) +
    (data?.jobs?.length || 0);

  return (
    <div className="space-y-6 animate-in fade-in">
      <div>
        <h1 className="text-3xl font-display font-bold">Search</h1>
        <p className="text-muted-foreground mt-1">Find customers, properties, appliances, and jobs</p>
      </div>

      <div className="flex items-center relative max-w-xl">
        <SearchIcon className="w-5 h-5 absolute left-3 text-muted-foreground" />
        <Input
          placeholder="Search by name, address, serial number..."
          className="pl-10 h-12 text-base"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      </div>

      {query.trim().length >= 2 && (
        <>
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 bg-slate-100 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : isError && !data ? (
            <p className="text-destructive text-center py-12">Search failed. Please try again.</p>
          ) : totalResults === 0 ? (
            <p className="text-muted-foreground text-center py-12">No results found for "{query}"</p>
          ) : (
            <div className="space-y-8">
              {customers.length > 0 && (
                <div>
                  <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
                    <Users className="w-5 h-5 text-blue-500" /> Customers ({customers.length}{hasNextPage ? "+" : ""})
                  </h2>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {customers.map((c) => (
                      <Link key={c.id} href={`/customers/${c.id}`}>
                        <Card className="p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer">
                          <p className="font-bold">{c.business_name || `${c.first_name} ${c.last_name}`}</p>
                          {c.business_name ? <p className="text-xs text-muted-foreground">{c.first_name} {c.last_name}</p> : null}
                          <p className="text-sm text-muted-foreground">{c.phone || c.email || ""}</p>
                        </Card>
                      </Link>
                    ))}
                  </div>
                  {isFetchNextPageError && <p className="text-destructive mt-3">Could not load more customers. Please try again.</p>}
                  {hasNextPage && (
                    <button
                      type="button"
                      className="mt-3 text-sm font-medium text-primary hover:underline disabled:opacity-50"
                      disabled={isFetchingNextPage}
                      onClick={() => void fetchNextPage()}
                    >
                      {isFetchingNextPage ? "Loading..." : "Load more customers"}
                    </button>
                  )}
                </div>
              )}

              {data?.properties && data.properties.length > 0 && (
                <div>
                  <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
                    <Home className="w-5 h-5 text-emerald-500" /> Properties ({data.properties.length})
                  </h2>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {data.properties.map((p) => (
                      <Link key={p.id} href={`/properties/${p.id}`}>
                        <Card className="p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer">
                          <p className="font-bold">{p.address_line1}</p>
                          <p className="text-sm text-muted-foreground">{p.city} {p.postcode}</p>
                        </Card>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {data?.jobs && data.jobs.length > 0 && (
                <div>
                  <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
                    <Briefcase className="w-5 h-5 text-purple-500" /> Jobs ({data.jobs.length})
                  </h2>
                  <div className="space-y-3">
                    {data.jobs.map((j) => (
                      <Link key={j.id} href={`/jobs/${j.id}`}>
                        <Card className="p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer">
                          <div className="flex justify-between items-start">
                            <div>
                              <p className="font-bold">{j.customer_name}</p>
                              <p className="text-sm text-muted-foreground">{j.property_address}</p>
                            </div>
                            <span className="text-xs font-semibold px-2 py-1 rounded-md bg-slate-100 capitalize">
                              {j.status?.replace("_", " ")}
                            </span>
                          </div>
                        </Card>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {data?.appliances && data.appliances.length > 0 && (
                <div>
                  <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
                    <Wrench className="w-5 h-5 text-amber-500" /> Appliances ({data.appliances.length})
                  </h2>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {data.appliances.map((a) => (
                      <Link key={a.id} href={`/properties/${a.property_id}`}>
                        <Card className="p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer">
                          <p className="font-bold">{a.manufacturer || "Appliance"} {a.model || ""}</p>
                          <p className="text-sm text-muted-foreground">{a.serial_number || "No serial number"}</p>
                          <p className="text-xs text-muted-foreground mt-1">{a.property_address || ""}</p>
                        </Card>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function SearchPage() {
  const { hasFeature } = usePlanFeatures();

  if (!hasFeature("job_management")) {
    return <UpgradePrompt feature="job_management" />;
  }

  return <SearchContent />;
}
