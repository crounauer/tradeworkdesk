import { createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { useServiceRecordDraft, type ServiceRecordDraftState } from "./use-service-record-draft";

const mocks = vi.hoisted(() => ({
  appliances: [{ id: "appliance", fuel_type: "oil", manufacturer: "Oil make", model: "Oil model" }],
  record: {
    id: "record", appliance_id: "appliance", arrival_time: "2026-01-01T09:00:00Z",
    appliance_make: "Oil make", appliance_model: "Oil model", appliance_type: "regular",
    appliance_location_within_property: "Kitchen", burner_make_model: "Sapphire",
    appliance_condition: "Good", flue_inspection: "Passed", combustion_co2: "9",
    combustion_co: "10", combustion_o2: "4", combustion_temp: "150",
    smoke_test: "Passed", work_completed: "Serviced", appliance_safe: true,
    safety_devices_notes: "Expansion Vessel Notes: Pressure checked",
    parts_required: "Previously recorded parts", additional_notes: "Previously recorded notes",
  },
  updatedAt: 1,
  mutateAsync: vi.fn(),
  toast: vi.fn(),
  setLocation: vi.fn(),
}));
vi.mock("@workspace/api-client-react", () => ({
  useGetJob: () => ({ data: { property_id: "property", appliance_id: "appliance", appliance: mocks.appliances[0] }, isLoading: false, isError: false }),
  useListAppliances: () => ({ data: mocks.appliances, isLoading: false, isError: false }),
  useCreateServiceRecord: () => ({ mutateAsync: mocks.mutateAsync }),
  useUpdateServiceRecord: () => ({ mutateAsync: mocks.mutateAsync }),
  getListAppliancesQueryKey: () => ["appliances"],
  customFetch: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data: queryKey[0] === "/api/jobs/job/appliances" ? mocks.appliances : mocks.record,
    isLoading: false, isError: false, dataUpdatedAt: mocks.updatedAt,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
vi.mock("wouter", () => ({
  useParams: () => ({ jobId: "job" }),
  useSearch: () => "appliance_id=appliance",
  useLocation: () => ["", mocks.setLocation],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user" }, profile: { tenant_id: "tenant" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));

import ServiceRecordForm from "../pages/service-record-form";

let root: Root;
let container: HTMLDivElement;
const initialState = (): ServiceRecordDraftState => ({
  burnerStages: "single", oilStep: 1, selectedApplianceId: "appliance",
  modulationReadings: Array.from({ length: 16 }, () => ({ fan_speed: "", co2: "", o2: "", co: "", nox: "" })),
});

function Harness({ storageKey, saveRecord }: { storageKey: string; saveRecord: () => Promise<void> }) {
  const form = useForm({ defaultValues: { notes: "", service_date: "2026-01-01", appliance_safe: false } });
  const [state, setState] = useState(initialState);
  const [saveStatus, setSaveStatus] = useState("");
  const draft = useServiceRecordDraft({ storageKey, enabled: true, form, state, onRestore: setState });
  return createElement("div", null,
    createElement("input", { "aria-label": "Notes", ...form.register("notes") }),
    createElement("select", {
      "aria-label": "Stage", value: state.burnerStages,
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
        draft.markChanged();
        setState({ ...state, burnerStages: event.target.value as ServiceRecordDraftState["burnerStages"], oilStep: 3 });
      },
    }, ...["single", "two", "fully_modulating"].map((value) => createElement("option", { key: value, value }, value))),
    ...state.modulationReadings.map((row, index) => createElement("input", {
      key: index, "aria-label": `CO2 ${index + 5}`, value: row.co2,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        draft.markChanged();
        setState({ ...state, modulationReadings: state.modulationReadings.map((reading, i) =>
          i === index ? { ...reading, co2: event.target.value } : reading) });
      },
    })),
    createElement("output", { "data-status": true }, draft.status),
    createElement("button", { onClick: async () => {
      try { await saveRecord(); draft.clear(); setSaveStatus("success"); }
      catch { setSaveStatus("failed"); }
    } }, "Save record"),
    createElement("output", { "data-save": true }, saveStatus),
  );
}

async function mount(storageKey = "tenant:user:job:oil:appliance", saveRecord = async () => {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  root.render(createElement(Harness, { key: storageKey, storageKey, saveRecord }));
  await expect.element(page.getByRole("textbox", { name: "Notes", exact: true })).toBeVisible();
}

function unmount() { root.unmount(); container.remove(); }
const status = () => container.querySelector("[data-status]")?.textContent;
const saved = (key = "tenant:user:job:oil:appliance") => JSON.parse(localStorage.getItem(key) || "null");

describe("service record drafts", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { unmount(); vi.restoreAllMocks(); });

  it("restores form values, stage, wizard step and all Sapphire rows after leaving and returning", async () => {
    await mount();
    await page.getByRole("textbox", { name: "Notes", exact: true }).fill("Unfinished service");
    await page.getByRole("combobox", { name: "Stage" }).selectOptions("fully_modulating");
    await page.getByRole("textbox", { name: "CO2 5", exact: true }).fill("8.5");
    await page.getByRole("textbox", { name: "CO2 20", exact: true }).fill("10.1");
    await expect.poll(() => saved()?.state.modulationReadings[15].co2).toBe("10.1");
    const snapshot = saved();
    window.dispatchEvent(new Event("pagehide"));
    unmount();
    await mount();
    await expect.poll(status).toBe("restored");
    await expect.element(page.getByRole("textbox", { name: "Notes", exact: true })).toHaveValue("Unfinished service");
    await expect.element(page.getByRole("combobox", { name: "Stage" })).toHaveValue("fully_modulating");
    await expect.element(page.getByRole("textbox", { name: "CO2 20", exact: true })).toHaveValue("10.1");
    expect(saved()).toEqual(snapshot);
    expect(snapshot.state.oilStep).toBe(3);
    expect(snapshot.state.modulationReadings).toHaveLength(16);
  });

  it("keeps drafts after failed saves and removes them only after successful saves, without recreating on exit", async () => {
    const saveRecord = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(undefined);
    await mount(undefined, saveRecord);
    await page.getByRole("textbox", { name: "Notes", exact: true }).fill("Keep this");
    await expect.poll(status).toBe("saved");
    await page.getByRole("button", { name: "Save record" }).click();
    await expect.poll(() => container.querySelector("[data-save]")?.textContent).toBe("failed");
    expect(saved().values.notes).toBe("Keep this");
    await page.getByRole("button", { name: "Save record" }).click();
    await expect.poll(() => container.querySelector("[data-save]")?.textContent).toBe("success");
    window.dispatchEvent(new Event("pagehide"));
    expect(saved()).toBeNull();
    unmount();
    await mount();
    await expect.element(page.getByRole("textbox", { name: "Notes", exact: true })).toHaveValue("");
  });

  it("isolates drafts by account, job, appliance and form mode", async () => {
    await mount();
    await page.getByRole("textbox", { name: "Notes", exact: true }).fill("Private draft");
    await expect.poll(status).toBe("saved");
    for (const key of ["other:user:job:oil:appliance", "tenant:other:job:oil:appliance",
      "tenant:user:other:oil:appliance", "tenant:user:job:gas:appliance", "tenant:user:job:oil:other"]) {
      unmount();
      await mount(key);
      await expect.element(page.getByRole("textbox", { name: "Notes", exact: true })).toHaveValue("");
    }
    expect(saved().values.notes).toBe("Private draft");
  });

  it("reports corrupt drafts and storage failures rather than claiming a save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("tenant:user:job:oil:appliance", '{"state":{}}');
    await mount();
    await expect.poll(status).toBe("error");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
    await page.getByRole("textbox", { name: "Notes", exact: true }).fill("Still here");
    await expect.poll(status).toBe("error");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await expect.element(page.getByRole("textbox", { name: "Notes", exact: true })).toHaveValue("Still here");
  });

  it("protects real service edits from refetches, restores Sapphire inputs and retains the draft when the API fails", async () => {
    await mount();
    root.render(createElement(ServiceRecordForm, { oil: true }));
    await expect.element(page.getByPlaceholder("Oil make", { exact: true })).toBeVisible();
    await page.getByPlaceholder("Oil make", { exact: true }).fill("Edited make");
    await page.getByRole("button", { name: "3. Burner", exact: true }).click();
    await expect.element(page.getByRole("textbox", { name: "Expansion Vessel", exact: true })).toHaveValue("Pressure checked");
    await page.getByRole("textbox", { name: "Expansion Vessel", exact: true }).fill("Recharged to 1 bar");
    await page.getByRole("combobox").first().selectOptions("fully_modulating");
    await page.getByRole("row").nth(1).getByRole("textbox").nth(1).fill("9.2");
    const key = "service-record-draft:v1:tenant:user:job:oil:appliance";
    await expect.poll(() => saved(key)?.state.modulationReadings[0].co2).toBe("9.2");

    mocks.updatedAt++;
    flushSync(() => root.render(createElement(ServiceRecordForm, { oil: true })));
    await expect.element(page.getByRole("row").nth(1).getByRole("textbox").nth(1)).toHaveValue("9.2");
    await expect.element(page.getByRole("textbox", { name: "Expansion Vessel", exact: true })).toHaveValue("Recharged to 1 bar");
    unmount();
    await mount();
    root.render(createElement(ServiceRecordForm, { oil: true }));
    await expect.element(page.getByRole("row").nth(1).getByRole("textbox").nth(1)).toHaveValue("9.2");
    await expect.element(page.getByRole("textbox", { name: "Expansion Vessel", exact: true })).toHaveValue("Recharged to 1 bar");
    await page.getByRole("button", { name: "1. Appliance", exact: true }).click();
    await expect.element(page.getByPlaceholder("Oil make", { exact: true })).toHaveValue("Edited make");
    await page.getByRole("button", { name: "4. Outcome", exact: true }).click();
    expect(container.querySelector('[name="parts_required"]')).toBeNull();
    expect(container.querySelector('[name="additional_notes"]')).toBeNull();
    mocks.mutateAsync.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({});
    await page.getByRole("button", { name: "Update Record", exact: true }).click();
    await expect.poll(() => mocks.toast.mock.calls.map(([message]) => message.description)).toContain("Offline");
    expect(saved(key).state.modulationReadings[0].co2).toBe("9.2");
    await page.getByRole("button", { name: "Update Record", exact: true }).click();
    await expect.poll(() => localStorage.getItem(key)).toBeNull();
    expect(mocks.mutateAsync.mock.calls[1][0].data.appliance_make).toBe("Edited make");
    expect(JSON.parse(mocks.mutateAsync.mock.calls[1][0].data.modulation_readings)[0].co2).toBe("9.2");
    expect(mocks.mutateAsync.mock.calls[1][0].data.safety_devices_notes.split("\n")
      .filter((line: string) => line.startsWith("Expansion Vessel Notes:")))
      .toEqual(["Expansion Vessel Notes: Recharged to 1 bar"]);
    expect(mocks.mutateAsync.mock.calls[1][0].data.parts_required).toBe("Previously recorded parts");
    expect(mocks.mutateAsync.mock.calls[1][0].data.additional_notes).toBe("Previously recorded notes");
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(key)).toBeNull();
  });
});
