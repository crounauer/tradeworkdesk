import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { ScheduledWork } from "../lib/schedule";

const mocks = vi.hoisted(() => ({
  role: "admin",
  calendarError: false,
  homepageError: false,
  calendar: { jobs: [] as Array<ScheduledWork & { customer_name: string; job_type: string; job_type_name: string; technician_name: string | null; property_address: string; job_id?: string; visit_id?: string }>,
    profiles: [{ id: "a", full_name: "Alice", role: "admin", can_be_assigned_jobs: true }, { id: "b", full_name: "Bob", role: "technician" }],
    holidays: [{ id: "leave", name: "Alice leave", technician_id: "a", start_date: "", end_date: "", allow_bookings: false }],
    planning_queue: [{ id: "queue", customer_name: "Unscheduled Customer", job_type: "service", job_type_name: "Oil Boiler Service",
      status: "scheduled", scheduled_date: null, assigned_technician_id: null, technician_name: null, property_address: "Village Road" }],
    planning_queue_count: 1,
  },
  dashboard: { todays_jobs: [] as unknown[], upcoming_jobs: [] as unknown[], in_progress_jobs: [] as unknown[],
    follow_up_required: [] as unknown[], stats: {
      total_jobs_today: 3, total_customers: 10, completed_this_week: 2, overdue_count: 4,
      unpaid_invoices_count: 5, overdue_invoices_count: 2, awaiting_invoice_count: 3, awaiting_parts_count: 1,
    } },
  navigate: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ profile: { id: mocks.role === "technician" ? "b" : "user", role: mocks.role } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => true }) }));
vi.mock("@/hooks/use-init-data", () => ({ useInitData: () => ({ data: { overdueFollowUpsCount: 2, usageLimits: { currentUsers: 2, maxJobsPerMonth: 9999 } } }) }));
vi.mock("@/hooks/use-homepage-data", () => ({ useHomepageData: () => ({ data: { dashboard: mocks.dashboard }, isLoading: false, isError: mocks.homepageError, refetch: vi.fn() }) }));
vi.mock("@/hooks/use-calendar-data", () => ({ useCalendarData: () => ({ data: mocks.calendar, isError: mocks.calendarError, refetch: vi.fn() }) }));
vi.mock("@/components/add-to-homescreen", () => ({ default: () => null }));
vi.mock("@workspace/api-client-react", () => ({ useUpdateJob: () => ({ mutateAsync: vi.fn() }), customFetch: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("wouter", () => ({
  useLocation: () => ["", mocks.navigate],
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => createElement("a", { ...props, href }, children),
}));
vi.mock("@/components/quick-enquiry-dialog", () => ({ QuickEnquiryDialog: () => null }));

import Dashboard from "./dashboard";
import SchedulePage from "./schedule";

let root: Root;
let container: HTMLDivElement;
const dateOnly = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
async function mount(component: typeof Dashboard | typeof SchedulePage) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  root.render(createElement(component));
  await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
}
function appointment(id: string, name: string, engineer: string | null, time: string, duration = 60) {
  return { id, customer_name: name, job_type: "service", job_type_name: "Oil Boiler Service",
    technician_name: engineer === "a" ? "Alice" : engineer === "b" ? "Bob" : null,
    property_address: "Village Road", status: "scheduled", scheduled_date: dateOnly(new Date()),
    scheduled_time: time, estimated_duration: duration, assigned_technician_id: engineer };
}

describe("dashboard and schedule priorities", () => {
  beforeEach(() => {
    mocks.role = "admin"; mocks.calendarError = false; mocks.homepageError = false;
    mocks.navigate.mockReset();
    localStorage.clear();
    localStorage.setItem("twd-essential-setup-v1:user", JSON.stringify({ completed: true, shownCount: 0, dismissed: false }));
    localStorage.setItem("twd-essential-setup-v1:b", JSON.stringify({ completed: true, shownCount: 0, dismissed: false }));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([{ id: "service", is_active: true }]));
    mocks.calendar.jobs = [
      appointment("primary", "Primary Customer", "a", "09:00", 120),
      { ...appointment("hidden", "Hidden Clash", "a", "10:30"), status: "awaiting_parts" },
      appointment("bob", "Bob Customer", "b", "11:00"),
      { ...appointment("visit", "Primary Customer", "b", "14:00"), visit_id: "visit", job_id: "primary" },
    ];
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    mocks.dashboard.in_progress_jobs = [{ ...appointment("old", "Unfinished Customer", "a", "09:00"), scheduled_date: dateOnly(yesterday), status: "in_progress" }];
    mocks.calendar.holidays[0].start_date = mocks.calendar.holidays[0].end_date = dateOnly(new Date());
  });
  afterEach(() => { root.unmount(); container.remove(); vi.restoreAllMocks(); });

  it("unifies today's work, keeps distinct visits and older unfinished jobs, and scopes engineers without changing business totals", async () => {
    await mount(Dashboard);
    await expect.element(page.getByRole("heading", { name: "Today's work", exact: true })).toBeVisible();
    expect(container.querySelectorAll('a[href="/jobs/primary"]')).toHaveLength(2);
    expect(container.querySelector('a[href="/jobs/old"]')?.textContent).toContain("Unfinished earlier job");
    expect(container.querySelectorAll("h2")).not.toContainEqual(expect.objectContaining({ textContent: "In Progress" }));
    await page.getByRole("combobox", { name: "Today's work", exact: true }).selectOptions("a");
    await expect.poll(() => container.querySelectorAll('a[href="/jobs/primary"]').length).toBe(1);
    expect(container.querySelector('a[href="/jobs/bob"]')).toBeNull();
    expect(container.querySelector('a[href="/jobs?status=completed"]')?.textContent).toContain("3");
    expect(container.textContent).toContain("Company-wide totals");
    const hours = [...container.querySelectorAll("summary")].find(element => element.textContent === "Booked hours")!;
    hours.click();
    expect(container.textContent).toContain("Today: 3h");
  });

  it("shows clear failures instead of success-shaped dashboard counts", async () => {
    mocks.homepageError = true; mocks.calendarError = true;
    await mount(Dashboard);
    await expect.element(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    expect(container.querySelector('a[href="/invoices?status=overdue"]')?.textContent).toContain("—");
    expect(container.textContent).toContain("The live schedule could not be refreshed");
  });

  it("makes the schedule booking-focused and displays details, booked hours, backlog and conflicts with hidden appointments", async () => {
    await mount(SchedulePage);
    await expect.element(page.getByRole("combobox", { name: "Filter by engineer" })).toBeVisible();
    expect(container.textContent).not.toContain("+ Quote");
    expect(container.textContent).not.toContain("+ Invoice");
    expect(container.textContent).toContain("Oil Boiler Service");
    expect(container.textContent).toContain("Additional visit");
    expect(container.textContent).toContain("Alice: 3h booked");
    await page.getByRole("combobox", { name: "Filter by status" }).selectOptions("scheduled");
    await expect.poll(() => container.querySelectorAll("[data-job-card]").length).toBe(3);
    expect(container.textContent).toContain("Scheduling warning");
    expect(container.textContent).toContain("Overlapping appointment");
    const backlog = [...container.querySelectorAll("summary")].find(element => element.textContent?.startsWith("Unassigned /"))!;
    backlog.click();
    await page.getByRole("button", { name: /Unscheduled Customer/ }).click();
    expect(mocks.navigate).toHaveBeenCalledWith("/jobs/queue");
    await page.getByRole("combobox", { name: "Filter by engineer" }).selectOptions("b");
    await expect.poll(() => container.querySelectorAll("[data-job-card]").length).toBe(2);
    expect(container.textContent).not.toContain("Alice: 3h booked");
  });

  it("keeps engineer pages personal and hides business financial actions and assignment filters", async () => {
    mocks.role = "technician";
    mocks.calendar.jobs = mocks.calendar.jobs.filter(job => job.assigned_technician_id === "b");
    mocks.dashboard.in_progress_jobs = [];
    await mount(Dashboard);
    await expect.element(page.getByRole("heading", { name: "My work today" })).toBeVisible();
    expect(container.textContent).not.toContain("Awaiting invoicing");
    expect(container.textContent).not.toContain("Business summary");
    root.render(createElement(SchedulePage));
    await expect.element(page.getByRole("heading", { name: "My appointments" })).toBeVisible();
    expect(container.querySelector('[aria-label="Filter by engineer"]')).toBeNull();
    expect(container.querySelectorAll('[draggable="true"]')).toHaveLength(0);
  });
});
