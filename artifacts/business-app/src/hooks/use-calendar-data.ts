import { useQuery } from "@tanstack/react-query";
import { fetchWithTimeout } from "@/lib/fetch-with-timeout";

interface CalendarJob {
  id: string;
  job_id?: string;
  visit_id?: string;
  customer_name?: string | null;
  property_address?: string | null;
  technician_name?: string | null;
  assigned_technician_id?: string | null;
  job_type: string;
  job_type_name?: string | null;
  status: string;
  priority: string;
  customer_confirmation_status?: "pending" | "confirmed" | "change_requested" | null;
  customer_confirmed_at?: string | null;
  customer_change_requested_at?: string | null;
  scheduled_date: string;
  scheduled_time?: string | null;
  estimated_duration?: number | null;
  all_day?: boolean | null;
  visit_intent?: "standard" | "estimate" | null;
  scheduled_end_date?: string | null;
  arrival_time?: string | null;
  departure_time?: string | null;
  property_latitude?: number | null;
  property_longitude?: number | null;
  property_postcode?: string | null;
}

interface CalendarProfile {
  id: string;
  full_name: string;
  role: string;
  [k: string]: unknown;
}

interface CalendarHoliday {
  id: string;
  tenant_id: string;
  technician_id: string | null;
  technician_name?: string | null;
  name: string;
  start_date: string;
  end_date: string;
  start_time?: string | null;
  end_time?: string | null;
  holiday_type: "technician_leave" | "technician_away" | "technician_sick" | "public_holiday" | "bank_holiday";
  notes?: string | null;
  allow_bookings?: boolean;
  source?: string;
}

interface CalendarData {
  jobs: CalendarJob[];
  holidays: CalendarHoliday[];
  profiles: CalendarProfile[];
  date_range: { date_from: string; date_to: string };
  planning_queue?: Array<Omit<CalendarJob, "scheduled_date"> & { scheduled_date: string | null }>;
  planning_queue_count?: number;
  is_partial?: boolean;
}

export function useCalendarData(params?: { date_from?: string; date_to?: string }) {
  const searchParams = new URLSearchParams();
  if (params?.date_from) searchParams.set("date_from", params.date_from);
  if (params?.date_to) searchParams.set("date_to", params.date_to);
  const qs = searchParams.toString();

  return useQuery<CalendarData>({
    queryKey: ["/api/calendar", qs],
    queryFn: async ({ signal }) => {
      const res = await fetchWithTimeout(`${import.meta.env.BASE_URL}api/calendar${qs ? `?${qs}` : ""}`, { signal });
      if (!res.ok) throw new Error("Unable to load the schedule. Please try again.");
      return res.json() as Promise<CalendarData>;
    },
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 10 * 60_000,
  });
}
