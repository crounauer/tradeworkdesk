import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: "",
  appliances: [{ id: "oil-appliance", fuel_type: "oil", manufacturer: "Oil make", model: "Oil model" }],
  propertyAppliances: [{ id: "oil-appliance", fuel_type: "oil", manufacturer: "Oil make", model: "Oil model" }],
  query: vi.fn(),
  savedType: null as string | null,
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetJob: () => ({ data: { property_id: "property", appliance_id: "gas-appliance", appliance: { fuel_type: "gas", manufacturer: "Gas make" } }, isLoading: false, isError: false }),
  useListAppliances: () => ({ data: mocks.propertyAppliances, isLoading: false, isError: false }),
  useCreateServiceRecord: () => ({}),
  useUpdateServiceRecord: () => ({}),
  getListAppliancesQueryKey: () => ["appliances"],
  customFetch: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.query,
  useQueryClient: () => ({}),
}));
vi.mock("wouter", () => ({
  useParams: () => ({ jobId: "job" }),
  useSearch: () => mocks.search,
  useLocation: () => ["", vi.fn()],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user" }, profile: {} }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import ServiceRecordForm from "./service-record-form";

describe("service record fuel selection", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.savedType = null;
    mocks.appliances = [{ id: "oil-appliance", fuel_type: "oil", manufacturer: "Oil make", model: "Oil model" }];
    mocks.propertyAppliances = [...mocks.appliances];
    mocks.query.mockReset().mockImplementation(({ queryKey }: { queryKey: string[] }) => ({
      data: queryKey[0] === "/api/jobs/job/appliances" ? mocks.appliances : mocks.savedType ? { appliance_type: mocks.savedType } : null,
      isLoading: false,
      isError: false,
      dataUpdatedAt: 0,
    }));
  });

  it("opens the oil form for an oil appliance even when the job links to gas", () => {
    mocks.search = "appliance_id=oil-appliance";
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toContain("Oil Service Record");
    expect(html).not.toContain("CP12 / Gas Safe Details");
    expect(html).toContain("Oil make");
    expect(html).not.toContain("Gas make");
    expect(mocks.query.mock.calls[1][0].queryKey).toEqual(["/api/service-records/job/job", "oil-appliance"]);
  });

  it("scopes an unqualified oil form to the oil appliance on a mixed-fuel job", () => {
    renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(mocks.query.mock.calls[1][0].queryKey).toEqual(["/api/service-records/job/job", "oil-appliance"]);
  });

  it("keeps the normal gas form and asks before choosing between oil appliances", () => {
    expect(renderToStaticMarkup(<ServiceRecordForm />)).toContain("CP12 / Gas Safe Details");
    mocks.appliances.push({ id: "second-oil", fuel_type: "oil", manufacturer: "Other", model: "Oil" });
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toContain("Select the appliance to service");
    expect(html).not.toContain("CP12 / Gas Safe Details");
  });

  it("does not load or edit a gas appliance as an oil record", () => {
    mocks.search = "appliance_id=gas-appliance";
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toContain("not an oil appliance");
    expect(mocks.query.mock.calls[1][0].enabled).toBe(false);
  });

  it("allows an oil appliance still linked to an earlier job after a move", () => {
    mocks.search = "appliance_id=oil-appliance";
    mocks.propertyAppliances = [];
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toContain("Oil Service Record");
    expect(html).not.toContain("not an oil appliance");
    expect(mocks.query.mock.calls[1][0].enabled).toBe(true);
  });

  it("uses a dropdown prefilled from the linked appliance with an Other option", () => {
    mocks.search = "appliance_id=oil-appliance";
    Object.assign(mocks.appliances[0], { boiler_type: "regular" });
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toMatch(/<select[^>]*id="service-appliance-type"/);
    expect(html).toContain('<option value="regular" selected="">Regular</option>');
    expect(html).toContain('<option value="other">Other</option>');
  });

  it("preserves a saved custom type instead of replacing it with the linked appliance type", () => {
    mocks.search = "appliance_id=oil-appliance";
    Object.assign(mocks.appliances[0], { boiler_type: "regular" });
    mocks.savedType = "Utility";
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).toContain('<option value="Utility" selected="">Utility</option>');
    expect(html).not.toContain('<option value="regular" selected="">');
  });

  it("does not show the removed fuel supply details field", () => {
    const html = renderToStaticMarkup(<ServiceRecordForm oil />);
    expect(html).not.toContain("Fuel Supply Details");
    expect(html).not.toContain('name="fuel_supply_type_details"');
  });

  it("does not show parts required or additional notes in the work summary", () => {
    const html = renderToStaticMarkup(<ServiceRecordForm />);
    expect(html).not.toContain("Parts Required");
    expect(html).not.toContain("Additional Notes");
    expect(html).not.toContain('name="parts_required"');
    expect(html).not.toContain('name="additional_notes"');
    expect(html).toContain("Work Completed");
  });
});
