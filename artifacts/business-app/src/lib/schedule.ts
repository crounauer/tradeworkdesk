export interface ScheduledWork {
  id: string;
  status: string;
  scheduled_date: string | Date;
  scheduled_end_date?: string | null;
  scheduled_time?: string | null;
  estimated_duration?: number | null;
  all_day?: boolean | null;
  assigned_technician_id?: string | null;
}

interface Leave {
  name: string;
  technician_id: string | null;
  start_date: string;
  end_date: string;
  start_time?: string | null;
  end_time?: string | null;
  allow_bookings?: boolean;
}

export const BUSINESS_DAY_START_MINUTES = 9 * 60;
export const BUSINESS_DAY_END_MINUTES = 17 * 60;
export const BUSINESS_DAY_DURATION_MINUTES = BUSINESS_DAY_END_MINUTES - BUSINESS_DAY_START_MINUTES;

export function parseHourMinute(value: string) {
  const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

export function durationLabel(minutes: number): string {
  if (minutes <= 0) return "0h";
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function isAllDayJob(job: Pick<ScheduledWork, "all_day" | "estimated_duration">) {
  return job.all_day === true || job.estimated_duration == null;
}

export function getJobDurationMinutes(job: Pick<ScheduledWork, "all_day" | "estimated_duration">) {
  if (isAllDayJob(job)) return BUSINESS_DAY_DURATION_MINUTES;
  return Number.isFinite(job.estimated_duration) && Number(job.estimated_duration) > 0 ? Number(job.estimated_duration) : 60;
}

export function isActiveAppointment(job: Pick<ScheduledWork, "status">) {
  return !["completed", "cancelled", "invoiced", "follow_up_scheduled"].includes(job.status);
}

export function occursOn(job: ScheduledWork, date: string) {
  const start = typeof job.scheduled_date === "string" ? job.scheduled_date.slice(0, 10)
    : `${job.scheduled_date.getFullYear()}-${String(job.scheduled_date.getMonth() + 1).padStart(2, "0")}-${String(job.scheduled_date.getDate()).padStart(2, "0")}`;
  return start <= date && (job.scheduled_end_date?.slice(0, 10) || start) >= date;
}

function interval(job: ScheduledWork) {
  if (isAllDayJob(job)) return [BUSINESS_DAY_START_MINUTES, BUSINESS_DAY_END_MINUTES];
  const time = job.scheduled_time ? parseHourMinute(job.scheduled_time) : null;
  if (!time) return null;
  const start = time.hour * 60 + time.minute;
  return [start, start + getJobDurationMinutes(job)];
}

export function getScheduleWarnings(jobs: ScheduledWork[], holidays: Leave[], dates: string[]) {
  const warnings = new Map<string, Set<string>>();
  const add = (id: string, message: string) => {
    if (!warnings.has(id)) warnings.set(id, new Set());
    warnings.get(id)!.add(message);
  };
  for (const date of dates) {
    const active = jobs.filter(job => isActiveAppointment(job) && job.assigned_technician_id && occursOn(job, date));
    for (let index = 0; index < active.length; index++) {
      const job = active[index];
      const hours = interval(job);
      if (!hours) { add(job.id, "Appointment time missing"); continue; }
      for (const other of active.slice(index + 1)) {
        if (other.assigned_technician_id !== job.assigned_technician_id) continue;
        const otherHours = interval(other);
        if (otherHours && hours[0] < otherHours[1] && otherHours[0] < hours[1]) {
          add(job.id, `Overlapping appointment · ${date}`);
          add(other.id, `Overlapping appointment · ${date}`);
        }
      }
      for (const holiday of holidays) {
        if (holiday.allow_bookings === true || (holiday.technician_id && holiday.technician_id !== job.assigned_technician_id) ||
          date < holiday.start_date.slice(0, 10) || date > holiday.end_date.slice(0, 10)) continue;
        const start = holiday.start_time ? parseHourMinute(holiday.start_time) : null;
        const end = holiday.end_time ? parseHourMinute(holiday.end_time) : null;
        const timed = holiday.start_date.slice(0, 10) === holiday.end_date.slice(0, 10) && start && end;
        if (!timed || (hours[0] < end.hour * 60 + end.minute && start.hour * 60 + start.minute < hours[1])) {
          add(job.id, `${holiday.name} · ${date}`);
        }
      }
    }
  }
  return warnings;
}

export function getBookedWork(jobs: ScheduledWork[], dates: string[], technicianId?: string) {
  let minutes = 0;
  let allDay = 0;
  for (const date of dates) {
    for (const job of jobs) {
      if (!isActiveAppointment(job) || !occursOn(job, date) || (technicianId && job.assigned_technician_id !== technicianId)) continue;
      if (isAllDayJob(job)) allDay++;
      else minutes += getJobDurationMinutes(job);
    }
  }
  return { minutes, allDay };
}
