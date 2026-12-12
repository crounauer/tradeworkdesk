import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fuel: "",
  appliances: [] as Array<Record<string, string>>,
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetProperty: () => ({ data: { address_line1: "Example Road", appliances: mocks.appliances } }),
  useUpdateProperty: () => ({}),
  useDeleteProperty: () => ({}),
  useCreateAppliance: () => ({}),
}));
vi.mock("wouter", () => ({
  useParams: () => ({ id: "property" }),
  useSearch: () => "",
  useLocation: () => ["", vi.fn()],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
vi.mock("react-hook-form", () => ({
  useForm: () => ({
    register: () => ({}),
    handleSubmit: () => vi.fn(),
    reset: vi.fn(),
    watch: (name: string) => name === "fuel_type" ? mocks.fuel : "",
    setValue: vi.fn(),
  }),
  useFieldArray: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => false }) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/sms-send-dialog", () => ({ SmsSendDialog: () => null }));
vi.mock("@/components/customer-email-dialog", () => ({ CustomerEmailDialog: () => null }));

import PropertyDetail from "./property-detail";

describe("property appliance burner details", () => {
  beforeEach(() => {
    mocks.fuel = "";
    mocks.appliances = [];
  });

  it("shows recorded burner details and indicates when oil burner details are missing", () => {
    mocks.appliances = [
      { id: "one", fuel_type: "oil", burner_make: "Riello", burner_model: "RDB" },
      { id: "two", fuel_type: "oil" },
      { id: "three", fuel_type: "gas" },
    ];
    const html = renderToStaticMarkup(<PropertyDetail />);
    expect(html).toContain("Riello RDB");
    expect(html).toContain("Not recorded");
    expect(html.match(/Burner:/g)).toHaveLength(2);
  });

  it("shows burner inputs as soon as oil is selected, even without an appliance type", () => {
    mocks.fuel = "oil";
    const html = renderToStaticMarkup(<PropertyDetail />);
    expect(html).toContain("Burner Make");
    expect(html).toContain("Burner Model");
    mocks.fuel = "gas";
    expect(renderToStaticMarkup(<PropertyDetail />)).not.toContain("Burner Make");
  });
});
