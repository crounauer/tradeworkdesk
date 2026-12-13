import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ running: false, failed: false, configured: true, overture: false, extracting: false, online: false }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => queryKey[0] === "companies-house-enrichment-job"
    ? { isLoading: false, isError: false, data: { configured: mocks.configured, overture: mocks.overture ? { release: "2026-11-18.0" } : null, job: mocks.running ? { status: "running", total: 100, completed: 1, failed: 0 } : null } }
    : queryKey[0] === "companies-house-overture-import"
      ? { isLoading: false, isError: false, data: { worker_online: mocks.online, job: mocks.extracting ? { status: "running", progress: "Scanning official Overture data", matches_count: 7, error: null } : null } }
    : mocks.failed
      ? { isLoading: false, isError: true }
      : { isLoading: false, isError: false, isFetching: false, data: {
          total: 1, pageSize: 50, candidates: [{
            id: "1", company_number: "00123456", source: mocks.overture ? "overture" : "brave",
            source_details: mocks.overture ? { place_id: "place-1", release: "2026-11-18.0", addresses: [{ locality: "London", postcode: "SW1A 1AA" }], sources: [{ dataset: "meta", license: "CDLA" }] } : null,
            website_url: mocks.overture ? null : "https://example.com/", search_url: "https://example.com/contact",
            search_title: "Example", search_description: "A possible match", scrape_error: null, status: "pending",
            created_at: "2026-01-01T00:00:00Z",
            contacts: [{ type: "email", value: "office@example.com", source_url: "https://example.com/contact" }],
            companies_house_businesses: { company_name: "Example Plumbing", registered_town: "London", registered_postcode: null },
          }],
        } },
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import PlatformCompanyEnrichment from "./platform-company-enrichment";

describe("company enrichment review", () => {
  beforeEach(() => { mocks.running = false; mocks.failed = false; mocks.configured = true; mocks.overture = false; mocks.extracting = false; mocks.online = false; });

  it("shows candidate sources and requires an individual decision", () => {
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("Example Plumbing");
    expect(html).toContain("office@example.com");
    expect(html).toContain("https://example.com/contact");
    expect(html).toContain("Approve");
    expect(html).toContain("Reject");
    expect(html).toContain("remain private");
  });

  it("disables starting another pilot while one is running", () => {
    mocks.running = true;
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("1 of 100 processed");
    expect(html).toMatch(/disabled[^>]*>Run Brave pilot/);
    expect(html).toMatch(/disabled[^>]*>Run Overture pilot/);
  });

  it("shows a loading failure rather than an empty review queue", () => {
    mocks.failed = true;
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("Could not load review candidates");
    expect(html).not.toContain("No suggestions in this category");
  });

  it("explains why a pilot cannot run when the search key is missing", () => {
    mocks.configured = false;
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("Brave Search is not configured");
    expect(html).toMatch(/disabled[^>]*>Run Brave pilot/);
  });

  it("shows Overture attribution and address for contact-only suggestions", () => {
    mocks.configured = false;
    mocks.overture = true;
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("Overture Maps Foundation");
    expect(html).toContain("place-1");
    expect(html).toContain("SW1A 1AA");
    expect(html).toContain("meta (CDLA)");
    expect(html).toContain("Approve");
    expect(html).not.toMatch(/<button[^>]* disabled=""[^>]*>Run Overture pilot/);
  });

  it("explains offline local workers and disables duplicate extraction requests", () => {
    mocks.extracting = true;
    const html = renderToStaticMarkup(<PlatformCompanyEnrichment />);
    expect(html).toContain("Local Overture worker offline");
    expect(html).toContain("Scanning official Overture data");
    expect(html).toContain("7 matches");
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>Prepare Overture data/);
  });
});
