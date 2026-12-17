import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ result: {} as Record<string, unknown> }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => mocks.result }));
vi.mock("wouter", () => ({
  Link: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("recharts", () => ({
  BarChart: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null,
  ResponsiveContainer: () => null, Tooltip: () => null, Cell: () => null,
}));

import CustomerPortalReport from "./customer-portal-report";
import { PortalReportDrilldown } from "@/components/portal-report-drilldown";

describe("customer portal report drilldowns", () => {
  it("links each account and invoice metric to the matching filtered page", () => {
    mocks.result = {
      data: {
        kpis: {}, rates: {}, invoice_status_breakdown: [], portal_visible_invoice_statuses: [],
      },
      isLoading: false, isError: false,
    };
    const html = renderToStaticMarkup(<CustomerPortalReport />);
    for (const href of [
      "/customers?portalReport=registered_enabled", "/customers?portalReport=disabled_access",
      "/customers?portalReport=pending_access_requests", "/customers?portalReport=total_active_customers",
      "/customers?portalReport=active_7d", "/customers?portalReport=active_30d",
      "/invoices?portalReport=visible_invoices", "/invoices?portalReport=hidden_invoices",
      "/customers?portalReport=customers_visible_invoices", "/customers?portalReport=customers_hidden_invoices",
    ]) expect(html).toContain(`href="${href}"`);
  });

  it("shows filtered records and lets the user clear the filter", () => {
    mocks.result = {
      data: { items: [{ id: "1", label: "INV-1", description: "Customer · draft", href: "/invoices/1" }] },
      isLoading: false, isError: false,
    };
    const html = renderToStaticMarkup(<PortalReportDrilldown metric="hidden_invoices" kind="invoices" />);
    expect(html).toContain("Hidden invoices");
    expect(html).toContain('href="/invoices/1"');
    expect(html).toContain('href="/invoices"');
    expect(html).toContain("Clear filter");
    expect(html).toContain("1 matching invoices");
  });

  it("shows errors instead of an empty results state", () => {
    mocks.result = { isLoading: false, isError: true, error: new Error("Permission denied") };
    const html = renderToStaticMarkup(<PortalReportDrilldown metric="pending_access_requests" kind="customers" />);
    expect(html).toContain("Permission denied");
    expect(html).not.toContain("No matching records");
  });
});
