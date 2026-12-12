import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fuel: "",
  boilerType: "",
  appliances: [] as Array<Record<string, string>>,
  submit: undefined as ((data: Record<string, string>) => Promise<void>) | undefined,
  create: vi.fn(),
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetProperty: () => ({ data: { address_line1: "Example Road", appliances: mocks.appliances } }),
  useUpdateProperty: () => ({}),
  useDeleteProperty: () => ({}),
  useCreateAppliance: () => ({ mutateAsync: mocks.create }),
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
    handleSubmit: (handler: (data: Record<string, string>) => Promise<void>) => {
      mocks.submit = handler;
      return vi.fn();
    },
    reset: vi.fn(),
    watch: (name: string) => name === "fuel_type" ? mocks.fuel : name === "boiler_type" ? mocks.boilerType : "",
    setValue: vi.fn(),
  }),
  useFieldArray: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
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
    mocks.boilerType = "";
    mocks.appliances = [];
    mocks.submit = undefined;
    mocks.create.mockReset().mockResolvedValue({});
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

  it("shows burner inputs for gas, LPG and oil, with oil-specific fields only for oil", () => {
    for (const fuel of ["gas", "lpg", "oil"]) {
      mocks.fuel = fuel;
      const html = renderToStaticMarkup(<PropertyDetail />);
      expect(html).toContain("Burner Make");
      expect(html).toContain("Burner Model");
      expect(html.includes("Pump Pressure")).toBe(fuel === "oil");
    }
    mocks.fuel = "electric";
    expect(renderToStaticMarkup(<PropertyDetail />)).not.toContain("Burner Make");
  });

  it("saves gas burner details without carrying over oil-specific values", async () => {
    mocks.fuel = "gas";
    renderToStaticMarkup(<PropertyDetail />);
    expect(mocks.submit).toBeDefined();
    await mocks.submit!({
      manufacturer: "", model: "", serial_number: "", boiler_type: "regular",
      fuel_type: "gas", system_type: "", location: "", installation_date: "",
      burner_make: "Riello", burner_model: "RDB", burner_stage: "two", nozzle_size: "0.5",
      pump_pressure: "10", notes: "",
    });
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fuel_type: "gas", burner_make: "Riello", burner_model: "RDB", burner_stage: undefined,
        nozzle_size: undefined, pump_pressure: undefined,
      }),
    });
  });

  it("offers and saves burner stages only for oil boilers", async () => {
    mocks.fuel = "oil";
    mocks.boilerType = "regular";
    const html = renderToStaticMarkup(<PropertyDetail />);
    expect(html).toContain("Single stage");
    expect(html).toContain("Twin stage");
    expect(html).toContain("Modulating");
    await mocks.submit!({
      manufacturer: "", model: "", serial_number: "", boiler_type: "regular",
      fuel_type: "oil", system_type: "", location: "", installation_date: "",
      burner_make: "", burner_model: "", burner_stage: "fully_modulating",
      nozzle_size: "", pump_pressure: "", notes: "",
    });
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({ burner_stage: "fully_modulating" }) });
    for (const [fuel, type] of [["gas", "regular"], ["oil", "aga"], ["electric", "heat_pump"], ["oil", "fire"]]) {
      mocks.fuel = fuel;
      mocks.boilerType = type;
      expect(renderToStaticMarkup(<PropertyDetail />)).not.toContain('id="property-burner-stage"');
    }
  });
});
