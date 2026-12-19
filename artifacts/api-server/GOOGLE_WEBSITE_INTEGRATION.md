# Google website connections

The website settings page can connect a tenant's GA4 and Search Console accounts using read-only OAuth. Connections and selected properties are tenant-scoped. AI reports, report schedules and social automation are not provided by this connection alone.

Google AI report generation is disabled until prepaid AI billing and refunds are implemented and verified. Do not remove the server-side gate or enable report generation before then. The approved price is 5 AI credits per report or daily check; social AI generation is planned at 5 credits per text generation and 30 per generated image. Schedules and social automation remain unfinished.

Before deploying the current API changes, apply and verify `supabase/migrations/0188_website_google_connections.sql` and `supabase/migrations/0189_website_google_ai_reports.sql`. Configure `GOOGLE_WEBSITE_CLIENT_ID`, `GOOGLE_WEBSITE_CLIENT_SECRET`, `APP_URL` and the existing `ACCOUNTING_ENCRYPTION_KEY` or `SOCIAL_ENCRYPTION_KEY` on the API. `APP_URL` must be the canonical HTTPS application origin. Register `<APP_URL>/api/website/google/callback` as the Google OAuth redirect URI.

Enable the Google Analytics Admin API, Google Analytics Data API and Search Console API in the Google Cloud project. Configure its OAuth consent screen and the `analytics.readonly` and `webmasters.readonly` scopes; complete any required Google verification or test-user configuration before use. Users must access the canonical `APP_URL` to connect.

The selected GA4 property must have web streams exclusively for active domains on the website. Search Console currently accepts URL-prefix properties for an active domain, not domain-wide properties. Disconnect removes the stored token from TradeWorkDesk; users can also revoke access in their Google account. Changing or losing the encryption key requires affected accounts to reconnect.
