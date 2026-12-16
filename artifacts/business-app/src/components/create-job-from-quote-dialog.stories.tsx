import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/hooks/use-auth";
import { CreateJobFromQuoteDialog } from "./create-job-from-quote-dialog";

let attempts: Array<Record<string, unknown>> = [];
let confirmClash = false;

function TestDialog() {
  const [client] = useState(() => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["me-init"], { profile: { id: "admin-1", role: "admin" }, planFeatures: { features: {} }, activeAddons: [] });
    return qc;
  });
  return <QueryClientProvider client={client}><AuthProvider>
    <CreateJobFromQuoteDialog open onOpenChange={fn()} quoteId="quote-1" quoteNumber="Q-1" customerId="customer-1" customerName="Customer" initialPropertyId="property-1" lineItems={[]} />
  </AuthProvider></QueryClientProvider>;
}

const meta = {
  title: "App/Create Job From Quote",
  render: () => <TestDialog />,
  beforeEach: () => {
    attempts = [];
    confirmClash = false;
    const originalFetch = globalThis.fetch;
    const originalConfirm = window.confirm;
    window.confirm = () => confirmClash;
    globalThis.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input), location.origin).pathname;
      if (path === "/api/admin/assignable-users") return Response.json([{ id: "tech-1", full_name: "Test Engineer" }]);
      if (path === "/api/properties") return Response.json([{ id: "property-1", address_line1: "Test Street", postcode: "NE1 1AA" }]);
      if (path === "/api/job-type-options") return Response.json([]);
      if (path === "/api/invoices/quote-1/create-job") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        attempts.push(body);
        if (!body.allow_job_clash) return Response.json({
          code: "TECHNICIAN_JOB_CLASH",
          conflict: { existing_job_id: "job-1", existing_job_ref: "JOB-1", scheduled_date: "2026-10-26", scheduled_time: "09:00", estimated_duration: 60 },
        }, { status: 409 });
        return Response.json({ job_id: "job-new" }, { status: 201 });
      }
      if (path === "/api/jobs/job-new") return Response.json({ id: "job-new", customer: {} });
      if (path === "/api/sms/availability") return Response.json({ available: false });
      throw new Error(`Unexpected request: ${path}`);
    };
    return () => { globalThis.fetch = originalFetch; window.confirm = originalConfirm; };
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const SoleTechnicianClashConfirmation: Story = {
  play: async ({ canvasElement }) => {
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole("dialog"));
    await waitFor(() => expect(dialog.getByLabelText("Assign Technician")).toHaveValue("Test Engineer"));
    const create = dialog.getByRole("button", { name: /Create Job/ });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await waitFor(() => expect(attempts).toHaveLength(1));
    await expect(attempts[0]).toMatchObject({ assigned_technician_id: "tech-1", allow_job_clash: false });
    await expect(create).toBeEnabled();
    confirmClash = true;
    await userEvent.click(create);
    await waitFor(() => expect(attempts).toHaveLength(3));
    await expect(attempts[2]).toEqual({ ...attempts[1], allow_job_clash: true });
  },
};
