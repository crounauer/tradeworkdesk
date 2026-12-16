import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/hooks/use-auth";
import FollowUps from "@/pages/follow-ups";

let requests: Array<Record<string, unknown>> = [];
let confirmClash = false;
let warning = "";
let originalTechnician: string | null = "tech-1";
let techniciansAvailable = true;
let techniciansFail = false;
let includeSecond = true;
let includeThird = false;

function TestPage() {
  const [client] = useState(() => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    queryClient.setQueryData(["me-init"], {
      profile: { id: "user-1", role: "admin", full_name: "Test User", email: "test@example.com" },
      planFeatures: { features: { job_management: true } }, activeAddons: [],
    });
    return queryClient;
  });
  return <QueryClientProvider client={client}><AuthProvider><FollowUps /></AuthProvider></QueryClientProvider>;
}

const meta = {
  title: "App/Follow-Up Booking",
  render: () => <TestPage />,
  beforeEach: () => {
    requests = [];
    confirmClash = false;
    warning = "";
    originalTechnician = "tech-1";
    techniciansAvailable = true;
    techniciansFail = false;
    includeSecond = true;
    includeThird = false;
    const originalFetch = globalThis.fetch;
    const originalConfirm = window.confirm;
    window.confirm = (message) => { warning = message ?? ""; return confirmClash; };
    globalThis.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input), location.origin).pathname;
      if (path === "/api/follow-ups") return Response.json({
        follow_ups: [{
          id: "follow-up-1", customer_id: "customer-1", customer_name: "Test Customer",
          property_id: "property-1", status: "parts_arrived", created_at: "2026-10-01",
          original_job_technician_id: originalTechnician,
        }],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      });
      if (path === "/api/admin/assignable-users") {
        if (techniciansFail) return Response.json({ error: "Unavailable" }, { status: 500 });
        return Response.json([
          ...(techniciansAvailable ? [{ id: "tech-1", full_name: "Test Engineer" }] : []),
          ...(includeSecond ? [{ id: "tech-2", full_name: "Other Engineer" }] : []),
          ...(includeThird ? [{ id: "tech-3", full_name: "Third Engineer" }] : []),
        ]);
      }
      if (path === "/api/follow-ups/follow-up-1/convert-to-job") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        requests.push(body);
        if (body.allow_job_clash !== true) return Response.json({
          code: "TECHNICIAN_JOB_CLASH",
          conflict: { existing_job_id: "job-1", existing_job_ref: "JOB-123", scheduled_date: "2026-11-20", scheduled_time: "09:00", estimated_duration: 60 },
        }, { status: 409 });
        return Response.json({ job_id: "job-new" }, { status: 201 });
      }
      if (path === "/api/jobs/job-new") return Response.json({ id: "job-new", customer_id: "customer-1", customer: { email: "test@example.com" } });
      if (path === "/api/me/init") return Response.json({
        profile: { id: "user-1", role: "admin" }, planFeatures: { features: { job_management: true } }, activeAddons: [],
      });
      throw new Error(`Unexpected test request: ${path}`);
    };
    return () => { globalThis.fetch = originalFetch; window.confirm = originalConfirm; };
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

async function submitBooking(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(await canvas.findByRole("button", { name: "Book Job" }));
  const dialog = within(await body.findByRole("dialog"));
  await userEvent.selectOptions(await dialog.findByRole("combobox"), "tech-1");
  await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
  return dialog;
}

export const DeclineClash: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await submitBooking(canvasElement);
    await waitFor(() => expect(warning).toContain("JOB-123"));
    await expect(warning).toContain("double-book");
    await expect(requests).toHaveLength(1);
    await expect(requests[0].allow_job_clash).toBe(false);
    await expect(dialog.getByRole("button", { name: "Book Job" })).toBeEnabled();
  },
};

export const AcceptClash: Story = {
  beforeEach: () => { confirmClash = true; },
  play: async ({ canvasElement }) => {
    await submitBooking(canvasElement);
    await waitFor(() => expect(requests).toHaveLength(2));
    await expect(requests[0].allow_job_clash).toBe(false);
    await expect(requests[1]).toEqual({ ...requests[0], allow_job_clash: true });
    await expect(await within(canvasElement.ownerDocument.body).findByText("Send Booking Confirmation?")).toBeVisible();
  },
};

export const OriginalTechnicianDefault: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await dialog.findByRole("option", { name: "Test Engineer" });
    await expect(dialog.getByLabelText("Technician")).toHaveValue("tech-1");
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBe("tech-1");
  },
};

export const ChangeTechnician: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await dialog.findByRole("option", { name: "Other Engineer" });
    await userEvent.selectOptions(dialog.getByLabelText("Technician"), "tech-2");
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBe("tech-2");
  },
};

export const UnassignedOriginal: Story = {
  beforeEach: () => { originalTechnician = null; },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await dialog.findByRole("option", { name: "Test Engineer" });
    await expect(dialog.getByLabelText("Technician")).toHaveValue("");
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBeNull();
  },
};

export const OriginalTechnicianUnavailable: Story = {
  beforeEach: () => { techniciansAvailable = false; includeThird = true; },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await expect(await dialog.findByRole("alert")).toHaveTextContent("no longer available");
    await expect(dialog.getByRole("button", { name: "Book Job" })).toBeDisabled();
    await userEvent.selectOptions(dialog.getByLabelText("Technician"), "");
    await expect(dialog.getByRole("button", { name: "Book Job" })).toBeEnabled();
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBeNull();
  },
};

export const SoleTechnician: Story = {
  beforeEach: () => { originalTechnician = null; includeSecond = false; },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByLabelText("Technician")).toHaveValue("Test Engineer"));
    await expect(dialog.queryByRole("option", { name: "Leave unassigned" })).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBe("tech-1");
    await expect(warning).toContain("JOB-123");
  },
};

export const NoEligibleTechnicians: Story = {
  beforeEach: () => { originalTechnician = null; techniciansAvailable = false; includeSecond = false; },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await dialog.findByRole("option", { name: "Leave unassigned" });
    await userEvent.click(dialog.getByRole("button", { name: "Book Job" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await expect(requests[0].assigned_technician_id).toBeNull();
  },
};

export const TechnicianLoadFails: Story = {
  beforeEach: () => { techniciansFail = true; },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Book Job" }));
    const dialog = within(await body.findByRole("dialog"));
    await expect(await dialog.findByRole("alert")).toHaveTextContent("Unable to load technicians");
    await expect(dialog.getByRole("button", { name: "Book Job" })).toBeDisabled();
    techniciansFail = false;
    await userEvent.click(dialog.getByRole("button", { name: "Retry" }));
    await dialog.findByRole("option", { name: "Test Engineer" });
    await expect(dialog.getByLabelText("Technician")).toHaveValue("tech-1");
    await expect(dialog.getByRole("button", { name: "Book Job" })).toBeEnabled();
  },
};
