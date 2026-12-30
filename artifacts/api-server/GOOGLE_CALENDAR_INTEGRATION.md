# Google Calendar integration

Google Calendar uses one platform-owned OAuth application. Configure these Fly secrets once:

- `GOOGLE_CALENDAR_CLIENT_ID`
- `GOOGLE_CALENDAR_CLIENT_SECRET`
- `APP_URL`
- `ACCOUNTING_ENCRYPTION_KEY` or `SOCIAL_ENCRYPTION_KEY`

Register `https://www.tradeworkdesk.co.uk/api/google/callback` as the OAuth web application's authorised redirect URI.

Tenant administrators only enable the integration and connect their own Google account. The refresh token and synchronized event mappings remain tenant-scoped and are not shared between companies.

Apply `supabase/migrations/0201_google_calendar_sync.sql` before deploying code that uses the integration.
Apply `supabase/migrations/0202_google_calendar_imports.sql` before deploying the one-time import workflow.
Apply `supabase/migrations/0203_google_calendar_auto_sync.sql` before enabling the separate ongoing TradeWorkDesk-to-Google toggle.

The tenant importer previews Google Calendar instances in a selected date range and requires an administrator to choose the customer, property, and job type for each event. Existing Google events remain owned by Google; disconnecting does not delete events that were imported into TradeWorkDesk.
