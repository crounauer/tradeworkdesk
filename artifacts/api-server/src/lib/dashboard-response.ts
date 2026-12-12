import { GetDashboardResponse } from "@workspace/api-zod";
import { z } from "zod";

const followUpJob = GetDashboardResponse.shape.follow_up_required.unwrap().element;

export const DashboardResponse = GetDashboardResponse.extend({
  in_progress_jobs: GetDashboardResponse.shape.todays_jobs,
  stats: GetDashboardResponse.shape.stats.unwrap().extend({
    awaiting_invoice_count: z.number().optional(),
    overdue_invoices_count: z.number().optional(),
    awaiting_parts_count: z.number().optional(),
  }).optional(),
  follow_up_required: z.array(
    followUpJob._def.left.extend({ property_id: z.string().uuid().nullable() }).and(followUpJob._def.right),
  ).optional(),
});
