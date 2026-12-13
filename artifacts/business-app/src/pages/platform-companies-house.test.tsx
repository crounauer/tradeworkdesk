import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ error: false }));
vi.mock("./platform-company-enrichment", () => ({ default: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => queryKey[0] === "platform-companies-house"
    ? {
        isLoading: false, isError: mocks.error, isFetching: false,
        data: mocks.error ? undefined : {
          total: 50378, pageSize: 50, businesses: [{
            company_number: "00123456", company_name: "Example Plumbing", company_status: "Active",
            registered_address_line1: "1 Example Road", registered_address_line2: null,
            registered_town: "London", registered_county: null, registered_country: "England", registered_postcode: "E1 1AA",
          }],
        },
      }
    : { isLoading: false },
}));

import PlatformCompaniesHouse from "./platform-companies-house";

describe("Companies House dashboard", () => {
  beforeEach(() => { mocks.error = false; });

  it("shows imported records and identifies the address as registered", () => {
    const html = renderToStaticMarkup(<PlatformCompaniesHouse />);
    expect(html).toContain("50,378 records found");
    expect(html).toContain("Example Plumbing");
    expect(html).toContain("00123456");
    expect(html).toContain("Registered address: 1 Example Road, London, England, E1 1AA");
    expect(html).toContain("not published in the directory");
  });

  it("shows an error rather than an empty result when the request fails", () => {
    mocks.error = true;
    const html = renderToStaticMarkup(<PlatformCompaniesHouse />);
    expect(html).toContain("Could not load Companies House records");
    expect(html).not.toContain("No records found");
  });
});
