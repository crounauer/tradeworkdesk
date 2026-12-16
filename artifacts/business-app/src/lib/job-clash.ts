export type JobClashConflict = {
  existing_job_id: string;
  existing_job_ref: string | null;
  scheduled_date: string;
  scheduled_time: string | null;
  scheduled_end_date?: string;
  estimated_duration: number;
};

export function formatJobClashConflict(conflict: JobClashConflict): string {
  const existingLabel = conflict.existing_job_ref || `#${conflict.existing_job_id.slice(0, 8)}`;
  const dateLabel = new Date(`${conflict.scheduled_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = conflict.scheduled_time ? `at ${conflict.scheduled_time.slice(0, 5)}` : "booked all day";
  const endDateLabel = conflict.scheduled_end_date
    ? new Date(`${conflict.scheduled_end_date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : null;
  return `This technician already has job ${existingLabel} ${time} ${endDateLabel ? `from ${dateLabel} to ${endDateLabel}` : `on ${dateLabel}`}.`;
}

export async function confirmJobClash<T>(
  save: (allowJobClash: boolean) => Promise<T>,
): Promise<{ saved: true; value: T } | { saved: false }> {
  try {
    return { saved: true, value: await save(false) };
  } catch (error) {
    if (!error || typeof error !== "object" || !("status" in error) || error.status !== 409 ||
        !("data" in error) || !error.data || typeof error.data !== "object" ||
        !("code" in error.data) || error.data.code !== "TECHNICIAN_JOB_CLASH" ||
        !("conflict" in error.data) || !error.data.conflict || typeof error.data.conflict !== "object") throw error;
    const conflict = error.data.conflict;
    if (!("existing_job_id" in conflict) || typeof conflict.existing_job_id !== "string" ||
        !("scheduled_date" in conflict) || typeof conflict.scheduled_date !== "string" ||
        !("existing_job_ref" in conflict) || (conflict.existing_job_ref !== null && typeof conflict.existing_job_ref !== "string") ||
        !("scheduled_time" in conflict) || (conflict.scheduled_time !== null && typeof conflict.scheduled_time !== "string") ||
        !("estimated_duration" in conflict) || typeof conflict.estimated_duration !== "number" ||
        ("scheduled_end_date" in conflict && typeof conflict.scheduled_end_date !== "string")) throw error;
    const details: JobClashConflict = {
      existing_job_id: conflict.existing_job_id,
      existing_job_ref: conflict.existing_job_ref,
      scheduled_date: conflict.scheduled_date,
      scheduled_time: conflict.scheduled_time,
      estimated_duration: conflict.estimated_duration,
      ...("scheduled_end_date" in conflict && typeof conflict.scheduled_end_date === "string" ? { scheduled_end_date: conflict.scheduled_end_date } : {}),
    };
    if (!window.confirm(`${formatJobClashConflict(details)}\n\nBook this job anyway? This will double-book the technician.`)) return { saved: false };
    return { saved: true, value: await save(true) };
  }
}
