ALTER TABLE platform_social_posts
  ADD COLUMN IF NOT EXISTS ai_source TEXT,
  ADD COLUMN IF NOT EXISTS ai_rationale TEXT,
  ADD COLUMN IF NOT EXISTS ai_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_notified_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS platform_social_posts_ai_entity_unique
  ON platform_social_posts (entity_id)
  WHERE entity_id LIKE 'ai-analytics:%';
