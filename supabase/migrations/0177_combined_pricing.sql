-- Create the combined plan without changing existing subscriptions or Stripe prices.
INSERT INTO public.plans (
  id, name, description, monthly_price, annual_price, per_user_price,
  max_users, max_jobs_per_month, features, is_active, is_legacy, is_popular, sort_order
)
VALUES (
  'f7f16b0d-4c5f-45d7-bb8b-b0515c289f33',
  'TradeWorkDesk Bundle',
  'Job management and website builder, with two users included.',
  17.50, 0, 2, 2, 9999,
  '{"job_management":true,"website_builder":true,"invoicing":true,"reports":true,"team_management":true,"scheduling":true}'::jsonb,
  true, false, true, 0
)
ON CONFLICT (id) DO NOTHING;

UPDATE public.plans
SET is_active = false, is_legacy = true
WHERE id <> 'f7f16b0d-4c5f-45d7-bb8b-b0515c289f33'
  AND monthly_price > 0
  AND is_active = true
  AND is_legacy = false;
