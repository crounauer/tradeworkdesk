-- Lets assistants also ask for draft quotes, bookings, reschedules and customer emails.
ALTER TABLE public.approval_requests
  -- What the assistant asked for. Worked out again on approval to spot changes.
  -- Null for older invoice requests, where entity_id is the job.
  ADD COLUMN IF NOT EXISTS input JSONB;

ALTER TABLE public.approval_requests DROP CONSTRAINT IF EXISTS approval_requests_action_check;
ALTER TABLE public.approval_requests ADD CONSTRAINT approval_requests_action_check
  CHECK (action IN ('create_job_invoice', 'create_quote', 'create_job', 'move_job', 'send_message'));
