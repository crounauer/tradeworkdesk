-- Profitable, usage-safe add-on packages.
-- Existing tenants retain the historical 500 GB base allowance. New tenants
-- receive 10 GB and can purchase recurring 10 GB storage packs.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS storage_base_limit_gb INTEGER NOT NULL DEFAULT 500;

UPDATE public.tenants
SET storage_base_limit_gb = 500
WHERE storage_base_limit_gb IS NULL OR storage_base_limit_gb <= 0;

ALTER TABLE public.tenants
  ALTER COLUMN storage_base_limit_gb SET DEFAULT 10;

UPDATE public.addons
SET usage_bundle_price = 75.00,
    usage_unit_label = 'SMS segments',
    description = 'Send SMS messages to customers. Credits are charged per SMS segment so long and Unicode messages are billed correctly.'
WHERE 'sms_messaging' = ANY(feature_keys);

UPDATE public.addons
SET usage_bundle_price = 65.00,
    description = 'Postcode lookup with full address and grid coordinates. Credits are charged only after a successful lookup.'
WHERE 'uk_address_lookup' = ANY(feature_keys);

UPDATE public.addons
SET usage_bundle_price = 25.00,
    usage_bundle_size = 2500,
    usage_unit_label = 'AI credits',
    description = 'Create and improve social posts, website copy and images. Credits are weighted to reflect supplier AI usage.'
WHERE 'ai_blog_writing' = ANY(feature_keys);

UPDATE public.addons
SET billing_model = 'monthly',
    monthly_price = 2.99,
    annual_price = 0,
    usage_bundle_price = 2.99,
    usage_bundle_size = 10,
    usage_unit_label = 'GB per month',
    stripe_price_id = NULL,
    stripe_price_id_annual = NULL,
    description = 'Add 10 GB of recurring photo storage for £2.99/month. The base plan for new accounts includes 10 GB.'
WHERE 'extra_photo_storage' = ANY(feature_keys);

CREATE TABLE IF NOT EXISTS public.tenant_storage_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  addon_id UUID NOT NULL REFERENCES public.addons(id) ON DELETE CASCADE,
  stripe_subscription_item_id TEXT NOT NULL,
  packs INTEGER NOT NULL DEFAULT 1 CHECK (packs > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, addon_id)
);

ALTER TABLE public.tenant_storage_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_tenant_storage_subscriptions_tenant
  ON public.tenant_storage_subscriptions(tenant_id);
