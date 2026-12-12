import { describe, expect, it } from "vitest";
import { getBookedWork, getScheduleWarnings, type ScheduledWork } from "./schedule";

const day = "2026-12-14";
const work = (id: string, time: string, duration = 60, engineer = "engineer"): ScheduledWork => ({
  id, status: "scheduled", scheduled_date: day, scheduled_time: time,
  estimated_duration: duration, assigned_technician_id: engineer,
});

describe("schedule planning", () => {
  it("warns about overlapping appointments, but not adjacent appointments or different engineers", () => {
    const warnings = getScheduleWarnings([work("a", "09:00", 120), work("b", "10:30"),
      work("adjacent", "11:30"), work("other", "09:30", 120, "other")], [], [day]);
    expect([...warnings.keys()]).toEqual(["a", "b"]);
  });

  it("ignores cancelled and completed appointments when detecting conflicts and booked hours", () => {
    const jobs = [work("a", "09:00"), { ...work("cancelled", "09:00"), status: "cancelled" },
      { ...work("completed", "09:00"), status: "completed" }];
    expect(getScheduleWarnings(jobs, [], [day]).size).toBe(0);
    expect(getBookedWork(jobs, [day]).minutes).toBe(60);
  });

  it("warns only for overlapping leave belonging to the engineer or a company closure", () => {
    const leave = { name: "Leave", technician_id: "engineer", start_date: day, end_date: day, start_time: "10:00", end_time: "12:00" };
    expect(getScheduleWarnings([work("a", "09:00")], [leave], [day]).size).toBe(0);
    expect(getScheduleWarnings([work("a", "10:30")], [leave], [day]).get("a")).toContain(`Leave · ${day}`);
    expect(getScheduleWarnings([work("a", "10:30", 60, "other")], [leave], [day]).size).toBe(0);
    expect(getScheduleWarnings([work("a", "10:30")], [{ ...leave, allow_bookings: true }], [day]).size).toBe(0);
    expect(getScheduleWarnings([work("a", "09:00")], [{ ...leave, technician_id: null, start_time: null, end_time: null }], [day]).has("a")).toBe(true);
  });

  it("counts booked minutes, includes separate visits and keeps all-day bookings separate", () => {
    const jobs = [work("job", "09:00", 180), work("visit", "14:00", 90),
      { ...work("all-day", "09:00"), all_day: true }];
    expect(getBookedWork(jobs, [day], "engineer")).toEqual({ minutes: 270, allDay: 1 });
    expect(getBookedWork(jobs, [day], "other")).toEqual({ minutes: 0, allDay: 0 });
  });

  it("checks each occupied day of a multi-day booking without including gaps between separate visits", () => {
    const multi = { ...work("multi", "09:00"), scheduled_end_date: "2026-12-16", all_day: true };
    const visit = { ...work("visit", "10:00"), scheduled_date: "2026-12-16" };
    expect(getScheduleWarnings([multi, visit], [], ["2026-12-16"]).has("visit")).toBe(true);
    expect(getBookedWork([multi], [day, "2026-12-15", "2026-12-16"])).toEqual({ minutes: 0, allDay: 3 });
    expect(getBookedWork([work("primary", "09:00"), visit], ["2026-12-15"])).toEqual({ minutes: 0, allDay: 0 });
  });

  it("reports missing appointment times instead of inventing an overlap", () => {
    const warnings = getScheduleWarnings([{ ...work("missing", "09:00"), scheduled_time: null }, work("a", "09:00")], [], [day]);
    expect(warnings.get("missing")).toEqual(new Set(["Appointment time missing"]));
    expect(warnings.has("a")).toBe(false);
  });
});
