import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  holidays: [] as Array<{ id: string; technician_id: string; name: string; start_date: string; end_date: string; holiday_type: string }>,
  isLoading: false,
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ profile: { id: "me", role: "admin" } }) }));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => true }) }));
vi.mock("@/hooks/use-company-settings", () => ({
  useCompanySettings: () => ({ data: {} }),
  useUpdateCompanySettings: () => ({ isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.holidays, isLoading: state.isLoading }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@workspace/api-client-react", () => ({ customFetch: vi.fn() }));

import LeaveHolidaysPage from "./leave-holidays";

describe("mobile My Leave disclosure", () => {
  beforeEach(() => {
    state.holidays = [];
    state.isLoading = false;
  });

  it("starts collapsed on mobile while retaining the list on desktop", () => {
    state.holidays = [
      { id: "1", technician_id: "me", name: "Holiday", start_date: "2026-07-01", end_date: "2026-07-01", holiday_type: "technician_leave" },
      { id: "2", technician_id: "me", name: "Appointment", start_date: "2026-08-01", end_date: "2026-08-01", holiday_type: "technician_away" },
      { id: "3", technician_id: "other", name: "Other leave", start_date: "2026-08-02", end_date: "2026-08-02", holiday_type: "technician_leave" },
    ];

    const html = renderToStaticMarkup(<LeaveHolidaysPage />);
    expect(html).toMatch(/aria-expanded="false" aria-controls="my-leave-entries"/);
    expect(html).toContain("View my leave (2)");
    expect(html).toMatch(/class="[^"]*hidden md:block[^"]*" id="my-leave-entries"/);
    expect(html).toContain("Appointment");
    expect(html).not.toContain("Other leave");
  });

  it("keeps the empty and loading messages visible without a disclosure", () => {
    let html = renderToStaticMarkup(<LeaveHolidaysPage />);
    expect(html).toContain("You have no leave booked.");
    expect(html).not.toContain('aria-controls="my-leave-entries"');
    expect(html).not.toMatch(/class="[^"]*hidden md:block[^"]*" id="my-leave-entries"/);

    state.isLoading = true;
    html = renderToStaticMarkup(<LeaveHolidaysPage />);
    expect(html).toContain("Loading your leave");
    expect(html).not.toContain('aria-controls="my-leave-entries"');
  });
});
