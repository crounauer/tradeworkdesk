# Overview

BoilerTech is a pnpm workspace monorepo using TypeScript, designed as a web application for managing boiler service technicians. Its primary purpose is to streamline the operations of boiler service companies by providing tools for job management, technician scheduling, service record keeping, and customer interaction. The platform aims to serve as a comprehensive solution for managing gas and oil appliance services, installations, and various inspections. The business vision is to become the leading software solution for heating engineers, enabling them to operate more efficiently, ensure compliance, and enhance customer satisfaction.

Key capabilities include: differentiated service record forms, commissioning records, multi-tenant architecture with role-based authorization, client-side PDF generation, invoice export, pluggable accounting integrations, Google Calendar sync, social media integration, a platform administration panel, a public-facing marketing site, customer CSV import, configurable job number prefixes, and a customer login portal.

# User Preferences

I prefer concise and straightforward explanations. When implementing new features or making changes, please prioritize an iterative development approach, making small, testable changes. Before making any major architectural decisions or significant code overhauls, please ask for my approval. Ensure all database changes are clearly documented and, where applicable, provided as migration scripts.

# System Architecture

The BoilerTech application is built as a pnpm workspace monorepo.

**Frontend (boiler-app):**
- **Technology Stack:** React, Vite, Tailwind CSS, shadcn/ui.
- **UI/UX:** Modern, accessible design using `shadcn/ui` and Tailwind CSS. Includes a marketing site with SEO-optimized content and a blog.
- **Authentication:** Supabase client-side authentication.
- **Routing:** `wouter` for client-side routing with protected routes.
- **API Communication:** Generated React Query hooks for data fetching, with a fetch interceptor for Supabase JWTs. Critical initial data is prefetched.
- **PDF Generation:** Client-side generation of service records and certificates using `jsPDF`.
- **Signature Capture:** Digital signature collection via `react-signature-canvas`.
- **Invoice Export:** Frontend components for viewing and exporting invoices in multiple formats.
- **Plan Feature Gating:** Dynamically enables/disables UI elements based on the user's subscription plan.
- **Social Media:** Admin interface for managing, scheduling, and dispatching AI-generated social media posts.
- **Offline Support (PWA):** Full offline job creation, updates, notes, and status changes using IndexedDB mutation queue with Background Sync API (fallback polling for unsupported browsers). Recently viewed job details cached for offline access. Duplicate mutation deduplication, actionable sync error guidance, and auto-sync on reconnection.

**Backend (api-server):**
- **Technology Stack:** Express 5.
- **Authentication:** Verifies JWT tokens via `supabaseAdmin.auth.getUser()` with token caching.
- **Authorization:** Role-based access control and resource-level authorization.
- **Init/Homepage Endpoints:** Optimized single endpoints to fetch combined initial data and dashboard statistics with server-side caching. `/me/init` uses pre-fetched data for usage limit calculations to avoid redundant DB queries.
- **Shared Utilities:** `verifyJobAccess` helper in `lib/verify-job-access.ts` used by all form route files (service records, inspections, etc.) to centralize job-level tenant and technician authorization checks.
- **Multi-tenancy:** All data is scoped by `tenant_id` with middleware enforcement. `requireTenant` also enforces tenant status — blocks API access for expired trials, suspended, and cancelled accounts (with 60s cached tenant status lookup). Exempt routes: `/me/init`, `/billing`, `/account`.
- **File Storage:** Handles file uploads to Supabase Storage, including server-side image compression and thumbnail generation with `sharp`.
- **Data Validation:** Uses Zod schemas for request and response validation.
- **Plan Feature Gating:** Middleware `requirePlanFeature()` gates API routes based on subscription plans.

**Database (Supabase PostgreSQL):**
- **Schema:** Defined in `supabase/migration.sql` with `tenant_id` in all data tables.
- **Row Level Security (RLS):** Implemented for data isolation.
- **Foreign Key Ownership Validation:** Ensures referenced foreign keys belong to the requesting user's tenant.
- **Drizzle ORM:** Schema definitions for reference; runtime queries use the Supabase client.

**Monorepo Structure:** Organizes frontend, backend, API specifications, generated client code, ORM schemas, and Supabase migrations.

**Feature Specifications:**
- **Monthly website reports:** Published websites receive a stored report for the preceding UTC calendar month in Reporting > Analytics, with a PDF download and an email to the tenant contact address. The score combines recorded traffic, publication state and bounded technical-crawl health. Crawls cover recursive/gzipped sitemaps, robots and indexability, redirect/canonical chains, HTTP/external links, hreflang and pagination, soft 404s, duplicate/similar content, URL shape, metadata and Open Graph image reachability, semantic structured data, accessibility basics, security headers, image/HTML performance signals and server response timings. `PAGESPEED_INSIGHTS_API_KEY` enables LCP, CLS and INP through PageSpeed Insights; otherwise those browser metrics are explicitly unavailable. Tenants can request a crawl manually; requests are background-processed, limited to one concurrent crawl per website and one new attempt per 24 hours, with recent successful results reused and progress exposed in Reporting. The API scheduler retries failed emails and catches up missed months after initialization. Apply `0185_website_monthly_reports.sql` and `0186_manual_website_technical_crawls.sql` before deploying the corresponding API release; reports begin with the month preceding the first scheduler run, not a full historical backfill.
- **Backup history and recovery:** Platform Settings > Database lists both platform database exports and tenant ZIP snapshots, including company, date, size, download and confirmed deletion. Tenant snapshots support selected-file validation and Restore as New Tenant; incomplete snapshots are blocked, included IDs are remapped, counts verified, profiles use disabled recovery identities without invitations, and the recovery company stays suspended. Domains, subscriptions/add-ons and push configuration are excluded. Platform database recovery is staging-only and operator-led; see [BACKUP-RECOVERY.md](./BACKUP-RECOVERY.md).
- **Tenant backups:** Manual Export Tenant Backup and scheduled tenant backups use the same media-inclusive v2 ZIP snapshot builder. New manual exports work with Validate Latest Backup and Restore as New Tenant. Legacy data-only `.json.gz` exports are not restore snapshots; create a new export before validating. Skipped tables or media are reported in the response and snapshot manifest. Auth users remain excluded and require separate mapping or invites.
- **Snapshot memory usage:** Tenant media downloads stream to isolated temporary files; ZIP creation and R2 upload stream from disk instead of retaining media and archive buffers in RAM. Temporary files are removed after upload or on failure. Sufficient temporary disk space is required for the media plus ZIP.
- **Booking availability:** All-day and untimed jobs reserve 08:00-17:00 on each date, leaving evenings available. The main Book Job form asks for confirmation before booking over an existing job or overlapping leave that allows bookings. Leave that disallows bookings still blocks the job. Other booking and rescheduling flows retain their existing clash rules.
- **Dynamic Forms:** Service record forms adapt based on appliance fuel type (gas/oil). Commissioning records for installations.
- **Platform Admin:** Super_admin management of tenants, plans, announcements, and audit logs.
- **Registration:** Multi-step company signup and invite-code registration. Gated behind a beta invite code system during private beta.
- **Beta Invite System:** Super admins can generate, manage, and track beta invite codes from `/platform/beta-invites`. Codes support max uses, optional email locking, expiry dates, and batch generation. Registration requires a valid beta code. Invite consumption is atomic (race-condition safe).
- **Sole Trader / Company Lifecycle:** Supports switching between sole trader and company modes, affecting pricing, team management, and job assignment.
- **Callout Rate Tiers:** Configurable callout rates based on time windows, with auto-resolution and manual overrides.
- **Product Catalogue:** Searchable product catalogue for parts and materials.
- **Invoice Export:** Supports CSV, QuickBooks IIF, Xero CSV, and Sage CSV formats.
- **Job Invoicing Workflow:** Completed jobs offer Create/Continue/View Invoice at the top, with a mobile quick-action bar above navigation. Billing-enabled users can Complete & Create Invoice; engineers can still complete without invoicing. Quick creation reuses linked drafts without overwriting manual edits; Refresh from Job remains explicit. Sending or marking a native invoice sent automatically moves its linked Completed job to Invoiced unless it has an active follow-up. Quotes, drafts, unfinished jobs and external accounting exports do not change job status. Partial status-update failures are logged and shown without suggesting a duplicate send. Invoice pages include Back to Job; admins retain manual Mark as Invoiced and Undo Invoiced. Unsend does not automatically undo job status.
- **Follow-up Billing:** Once a follow-up is booked and linked to a new job, the original job's time, parts and services become read-only for all roles, including API writes and legacy time/rate changes. A banner directs additions and corrections to the follow-up job. Carry-forward remains a one-time copy (parts always, time/services optionally); uncopied entries are not automatically included in the follow-up invoice. Original records remain visible. Pending, unbooked follow-ups do not lock billing. Removing the booked follow-up link restores editing. Existing invoice drafts still require an explicit Refresh from Job to pick up later changes.
- **Recipient Email Capture:** After successfully sending an invoice or quote for a customer with no saved email, offer to save the actual recipient address. Saving is optional and uses existing admin/office customer-edit permissions. Recheck the customer before saving to avoid replacing an email already added elsewhere. Save failures remain retryable without resending the document.
- **Send a Copy to Me:** Explicit user copies are independent messages and allow the user's email even when it matches the company's Reply-To address. Ordinary notification CC still excludes Reply-To and primary-recipient duplicates.
- **Mobile Job Layout:** Completion and invoice actions appear only in the bottom quick-action bar; secondary job actions are under More actions. Scheduled Visits follows the main job content on mobile. The work description precedes compact two-column metadata; desktop retains its expanded action layout. Mobile uses bottom navigation instead of top back links. More actions sits to the left of the customer confirmation badge, without a duplicated booking date, confirmation timestamp or reference-copy control.
- **Mobile Time Attended:** Start/Stop Time Attended sits below the More actions and customer confirmation row and creates or closes saved job time entries using the current time. Open entries survive refresh and update the Time Attended section. The action requires an internet connection and respects billing locks and entry-edit permissions; technician starts use company default rates, while admin/office starts use the selected/default callout rate.
- **Deleted Jobs:** Job details exclude inactive jobs, matching Schedule and Scheduled Visits. Deletion invalidates schedule caches immediately. Online detail-load failures show an error instead of falling back to offline job details.
- **Plan Feature Gating:** Base plan plus selectable add-ons, with features derived from a union of plan and add-on capabilities. A "Free" plan (£0, 1 user, 5 jobs/month, job_management + scheduling only) exists as a permanent freemium tier. Trial period is 30 days. When a trial expires, users can subscribe to a paid plan or continue on the free tier via `POST /api/me/switch-to-free`.
- **Email to Customer:** Attach up to five files from your device (5 MB combined) when emailing from a customer or job page. Job emails can also include job forms, photos, documents, and an invoice.
- **Customer Email Audit:** Use **View email** to read the sent message, preview photos, and open other attachments. Previews use existing Resend records and require read access on the configured Resend key; older or failed sends may no longer have retrievable content.
- **Customer merges:** Both records must be active. A database reservation prevents simultaneous merges involving either record, including reverse merges. Apply `0174_customer_merge_locks.sql` before deploying the matching API. If a crashed process leaves a reservation, verify no merge is still running and review both records before releasing that merge's `customer_merge_locks` rows.
- **Follow-up completion:** Completing a booked return job closes its follow-up. The original job moves from Follow-up Scheduled to Completed once no open follow-ups remain. An already-invoiced job without a linked invoice does not offer Create Invoice.
- **Leave editing:** In **Leave & Holidays → My Leave**, choose an all-day or timed block and whether bookings are allowed. For recurring leave, edit only the selected booking, that booking and later occurrences, or the whole series. Bulk edits apply only changed details and keep all booked dates fixed.
- **Company Document URLs:** Optional `rates_url` and `trading_terms_url` for customer-facing emails.
- **Customer Login Portal:** A separate frontend for customers to view their properties, appliances, service history, and download reports.
- **Enquiry Photos:** Photo uploads for enquiries with compression and thumbnail generation.
- **Geo Mapping:** Properties have optional `latitude`/`longitude`, with geocoding of addresses and an interactive map view for jobs.
- **Follow-Up Reminders:** Track jobs awaiting parts with a dedicated `follow_ups` table. Create follow-ups from completed/invoiced/awaiting-parts jobs via job detail page. Dedicated `/follow-ups` list page with status tabs (awaiting_parts, parts_arrived, booked, cancelled). Dashboard alert for overdue follow-ups and sidebar badge count. API routes: GET/POST/PATCH/DELETE `/api/follow-ups`, GET `/api/follow-ups/overdue-count`. Overdue count also included in `/api/me/init` response.

# External Dependencies

- **Supabase:** PostgreSQL Database, Auth, and Storage.
- **Orval:** API codegen tool.
- **jsPDF:** Client-side PDF generation.
- **react-signature-canvas:** Digital signature capture.
- **sharp:** Server-side image processing.
- **multer:** File upload handling.
- **OpenAI:** AI-generated content suggestions (social media feature).
- **X (formerly Twitter), Facebook, Instagram:** Social media integrations.
- **Leaflet / react-leaflet:** Interactive map rendering.
- **Nominatim / Mapbox:** Geocoding services.