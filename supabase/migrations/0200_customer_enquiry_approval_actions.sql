-- Lets assistants ask to create customers and enquiries through the same approval flow.
ALTER TABLE public.approval_requests
  DROP CONSTRAINT IF EXISTS approval_requests_action_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'approval_requests_action_check'
      AND conrelid = 'public.approval_requests'::regclass
  ) THEN
    ALTER TABLE public.approval_requests
      ADD CONSTRAINT approval_requests_action_check
      CHECK (action IN (
        'create_job_invoice',
        'create_quote',
        'create_customer',
        'create_enquiry',
        'create_job',
        'move_job',
        'send_message'
      ));
  END IF;
END
$$;
