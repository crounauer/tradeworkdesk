import assert from "node:assert/strict";
import test from "node:test";
import { GetJobResponse } from "@workspace/api-zod";

test("job detail keeps its note list, confirmation status and plain end date", () => {
  const id = "33333333-3333-4333-8333-333333333333";
  const createdAt = "2026-01-01T00:00:00Z";
  const job = GetJobResponse.parse({
    id, customer_id: id, property_id: id, job_type: "service", status: "scheduled", priority: "medium",
    scheduled_date: "2026-12-30", scheduled_end_date: "2026-12-31", is_active: true,
    customer_confirmation_status: "confirmed", from_quote_id: id,
    created_at: createdAt, updated_at: createdAt,
    notes: [{ id, job_id: id, author_id: id, content: "Call first", created_at: createdAt, updated_at: createdAt }],
  });
  assert.equal(job.notes?.[0].content, "Call first");
  assert.equal(job.customer_confirmation_status, "confirmed");
  assert.equal(job.from_quote_id, id);
  assert.equal(job.scheduled_end_date, "2026-12-31");
});
