import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/hooks/use-auth";
import { OfflineProvider } from "@/contexts/offline-context";
import { EditJobForm } from "@/pages/job-detail";

const engineer = { id: "engineer-1", full_name: "Test Engineer" };
let technicians = [engineer];
let technicianError = false;
let writes: Array<Record<string, unknown>> = [];
let confirmClash = false;

function TestForm() {
  const [client] = useState(() => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["me-init"], { profile: { id: "admin-1", role: "admin" }, planFeatures: { features: {} }, activeAddons: [] });
    return qc;
  });
  return (
    <QueryClientProvider client={client}>
      <AuthProvider><OfflineProvider>
        <EditJobForm job={{ id: "job-1", status: "completed", priority: "medium", scheduled_date: "2026-11-16", assigned_technician_id: null }} onClose={fn()} />
      </OfflineProvider></AuthProvider>
    </QueryClientProvider>
  );
}

const meta = {
  title: "App/Edit Job Assignment",
  render: () => <TestForm />,
  beforeEach: () => {
    technicians = [engineer];
    technicianError = false;
    writes = [];
    confirmClash = false;
    const originalFetch = globalThis.fetch;
    const originalConfirm = window.confirm;
    window.confirm = () => confirmClash;
    globalThis.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input), location.origin).pathname;
      if (path === "/api/admin/assignable-users") {
        return technicianError ? Response.json({ error: "Unavailable" }, { status: 500 }) : Response.json(technicians);
      }
      if (path === "/api/job-type-options") return Response.json([]);
      if (path === "/api/jobs/job-1" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        writes.push(body);
        if (body.allow_job_clash !== true) return Response.json({
          code: "TECHNICIAN_JOB_CLASH",
          conflict: { existing_job_id: "job-2", existing_job_ref: "JOB-2", scheduled_date: "2026-11-16", scheduled_time: "09:00", estimated_duration: 60 },
        }, { status: 409 });
        return Response.json({ id: "job-1" });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    return () => { globalThis.fetch = originalFetch; window.confirm = originalConfirm; };
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AssignSoleTechnicianAndConfirmClash: Story = {
  beforeEach: () => { confirmClash = true; },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByLabelText("Assign Technician")).toHaveValue("Test Engineer"));
    await expect(canvas.queryByRole("option", { name: "Unassigned" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    await expect(writes[0].assigned_technician_id).toBe("engineer-1");
    await expect(writes[1]).toEqual({ ...writes[0], allow_job_clash: true });
  },
};

export const MultipleTechniciansKeepChoice: Story = {
  beforeEach: () => { technicians = [engineer, { id: "engineer-2", full_name: "Other Engineer" }]; },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("option", { name: "Other Engineer" });
    await expect(canvas.getByLabelText("Assign Technician")).toHaveValue("");
    await userEvent.selectOptions(canvas.getByLabelText("Assign Technician"), "engineer-2");
    await userEvent.click(canvas.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await expect(writes[0].assigned_technician_id).toBe("engineer-2");
  },
};

export const TechnicianLoadFails: Story = {
  beforeEach: () => { technicianError = true; },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Failed to load technicians");
    await expect(canvas.getByLabelText("Assign Technician")).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await expect(writes[0]).not.toHaveProperty("assigned_technician_id");
  },
};
