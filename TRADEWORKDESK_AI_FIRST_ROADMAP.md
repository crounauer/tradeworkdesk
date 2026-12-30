# TradeWorkDesk AI-First Roadmap

## Outcome

Make AI a safe, useful way to operate TradeWorkDesk workflows, not a separate feature bolted onto the UI. People and compatible AI assistants should use the same domain rules, permissions, and audit trail. AI may prepare work; consequential actions remain under explicit user control.

## Current starting point

- The API is an Express application mounted under `/api`, with Supabase JWT authentication, tenant and role middleware, and tenant-scoped data access. See [app.ts](artifacts/api-server/src/app.ts) and [auth.ts](artifacts/api-server/src/middlewares/auth.ts).
- The repository has an OpenAPI specification and Orval-generated React Query and Zod clients. The runtime has many domain route modules; compare the spec against those modules before treating API coverage as complete. See [openapi.yaml](lib/api-spec/openapi.yaml), [orval.config.ts](lib/api-spec/orval.config.ts), and [API routes](artifacts/api-server/src/routes).
- Runtime domain handlers commonly call Supabase directly. AI-facing capabilities should call the same domain services and authorization checks, rather than introducing a second data-access path. For example, see [jobs.ts](artifacts/api-server/src/routes/jobs.ts) and [invoices.ts](artifacts/api-server/src/routes/invoices.ts).
- AI calls currently use a shared OpenAI client configured with an API key and base URL; this is useful configuration, but not yet a provider-neutral capability interface. See [client.ts](lib/integrations-openai-ai-server/src/client.ts).
- No MCP server or Model Context Protocol implementation was found in the repository search. Existing trade-specific records and workflows provide a foundation for a curated knowledge layer; see [replit.md](replit.md).

## Target architecture

```text
Web app / MCP clients
        |
Authenticated API and validated contracts
        |
Domain services: tenant scope, permissions, invariants, idempotency, audit
        |
Supabase and external integrations

AI workflow runner -> provider adapters
                   -> domain services
                   -> draft / approval / execution
```

The API is the security and business-rule boundary. MCP is an adapter to that API, not a database interface. AI workflows must not receive service-role credentials or bypass normal user permissions.

## Delivery sequence

### Phase 0 — Map workflows and action risk

Create an inventory of core capabilities across quotations, bookings, jobs, invoices, payments, and customer communications. For each, record the current UI path, API route, domain rules, tenant/role checks, side effects, existing review steps, and test coverage. Compare runtime routes with OpenAPI and identify gaps.

Classify actions before exposing them to AI:

| Risk | Initial policy |
|---|---|
| Read and summarize authorized records | Allow within the user's existing access |
| Prepare a draft or recommendation | Allow; label as AI-generated and preserve source links |
| Change an internal, reversible draft | Allow only through an authorized API and record an audit event |
| Send a quote, confirm a booking, issue/send an invoice, or send customer-facing communications | Require a human review of the exact action and payload |
| Capture/refund payment, change financial commitments, or perform destructive actions | Keep unavailable to autonomous AI; require a separate explicit authorization design |

**Exit:** agreed workflow inventory, risk matrix, pilot workflows, and baseline measures for completion, correction, time saved, and incidents.

### Phase 1 — Make core APIs dependable and contract-first

1. Establish an API coverage matrix from runtime route modules to OpenAPI operations, request/response schemas, generated clients, and tests. Add missing contracts for core workflows first.
2. Keep validation shared where practical through the existing Zod/OpenAPI generation path. Make errors, pagination, filtering, and status transitions consistent without breaking current clients.
3. Ensure each operation enforces tenant scope, role/resource access, ownership of referenced records, and feature gates server-side. Map any remaining browser-side domain writes and route them through the API.
4. Put reusable business operations in domain services that can be called by REST routes and MCP tools. Keep transport-specific parsing and response formatting in route adapters.
5. Add idempotency for retryable mutations, audit records for important transitions, and concurrency guards where duplicate execution would create commitments.

**Exit:** every pilot operation has a documented contract, server-side authorization and validation, idempotent retry behavior where needed, and tests for cross-tenant access and invalid state transitions.

### Phase 2 — Introduce a controlled approval and audit mechanism

Use the existing domain review patterns where they fit; do not assume one uniform approval model exists. Define a shared approval record or service only after the Phase 0 inventory identifies the common requirements.

An approval must identify the user, tenant, action, affected records, exact payload/version being approved, expiry, and outcome. If the underlying quote, invoice, booking, or message changes after review, invalidate the approval. Record who approved, who executed, and the final result. The UI should show the proposed change and its financial/customer impact before approval.

Start with draft creation. Require explicit human confirmation before sending a quote, confirming a booking, issuing/sending an invoice, or dispatching a customer message. Payment capture/refund and other high-impact financial operations remain blocked from AI execution until separately approved and tested.

**Status:** built for draft invoices, draft quotes, bookings, job moves, and customer emails.

- An assistant asks through a `request_*_approval` tool. The request appears at `/approvals`, where a person with the right role approves or rejects it. Assistant tokens can create requests, but the API refuses them on the approve and reject routes.
- Each action is defined in `approval-actions.ts`: who may use it, how to work out the preview, and how to carry it out. To add one, define it there, add its request route and contract, extend the database check (see migration `0199`), and add a tool and a card on the Approvals page.
- Apart from job invoices, approved work goes through the existing API routes as the approver, so their permission, clash, and notification rules apply.
- Each request stores what was asked for, what the approver was shown, and a fingerprint. Approval works everything out again and refuses if the fingerprint differs. Only emails can be edited before approval, by the approver.
- Requests expire after 7 days. Identical requests are not queued twice, at most 50 can wait per company, and only one approval can succeed.
- If the check fails to run, the request goes back to waiting. If the action itself fails part-way, it is marked failed with a warning to check before asking again.
- Requests and decisions are also written to `tenant_audit_log`.
- Enquiries are written by strangers, so their text is untrusted. Contact details typed into them are hidden from assistants, and the approver sees warnings about web addresses, unfinished wording, and prices that are not on the price list.

**Exit:** approval cannot be inferred from AI text, cannot authorize a different payload, is enforced by the API (not just the UI), and leaves an auditable trail.

### Phase 3 — Pilot a read-only MCP server

Build an isolated MCP adapter that authenticates a real user, resolves the user's tenant and role, and invokes the same API/domain services as the web app. Never expose generic SQL, Supabase access, service-role credentials, or unrestricted record dumps.

Begin with a small internal read-only tool set, such as:

- Find authorized jobs and view a job's current status and schedule.
- Check booking availability without creating a booking.
- Retrieve authorized customer/property/appliance context needed for a specific task.
- Read invoice and quote status, with sensitive fields minimized by purpose.

Give each tool a narrow input schema, bounded results, clear side-effect description, useful errors, rate limits, and telemetry. Treat notes, uploaded text, and other returned customer content as untrusted data, not instructions. Test malicious input and cross-tenant/tool-scope failures.

**Status:** the first server is built at `POST /api/mcp` and is off by default.

- Tools: `find_jobs`, `get_job`, `find_customers`, `check_booking_availability`, `find_invoices`, `get_invoice`, `find_enquiries`, `get_customer`, `find_prices`, `find_staff`, `find_approval_requests`, and the request tools described in Phase 2.
- Each tool calls the existing API route with the caller's own sign-in token, so tenant, role, MFA, and subscription checks match the web app. Super admin accounts are refused.
- Results contain only named fields. Notes, files, phone numbers, email addresses, and property access details are left out.
- `MCP_TENANT_IDS` selects the pilot tenants and switches the server off when empty. `MCP_DISABLED_TOOLS` switches off single tools.
- Assistants sign in through Supabase's OAuth server. Users approve access at `/oauth/consent` and disconnect from My Account.
- Supabase handles sign-in and approval, then our `/api/oauth/token` swaps the result for our own token and discards Supabase's login. Our tokens are stored as hashes (`assistant_connections`, migration `0198`), work only at `/api/mcp`, last an hour, and renew for up to 60 days between uses. Signing out of the web app does not end them; disconnecting in My Account does, straight away.
- The API refuses tokens Supabase issues to OAuth clients. Migration `0195` still blocks them from the database and storage APIs, in case an assistant exchanges a code with Supabase directly.
- An account with two-factor is refused unless a two-factor verified session approved that exact connection. The approval page registers the one-time code (`assistant_approvals`) before the assistant receives it. Matching on user or time instead would let someone with only the password connect alongside a genuine approval. Turning on two-factor after connecting means reconnecting.
- Claude is registered in Supabase as a public client. Client secrets are not supported.
- ChatGPT can register a public client automatically at `/api/oauth/register`. The endpoint accepts only official `chatgpt.com` connector callback URLs and creates the client in Supabase using the service role; global Supabase dynamic registration remains off.

To switch it on, in this order:

1. Deploy the API and frontend.
2. Run migrations `0195` to `0199` in the Supabase SQL Editor, in order.
3. In Supabase, under Authentication > OAuth Server, enable the server and set the authorization path to `/oauth/consent`. Keep dynamic client registration off.
4. Register Claude there as an OAuth client, using the callback URL it provides. ChatGPT registers through the restricted `/api/oauth/register` endpoint during connector setup.
5. Set `MCP_TENANT_IDS` on Fly to the pilot tenant IDs, then connect the assistant to `https://www.tradeworkdesk.co.uk/api/mcp`.

**Exit:** authenticated users can complete the selected read tasks through a compatible assistant; authorization matches the web API; no tested path crosses tenant or role boundaries.

### Phase 4 — Add draft-first, cross-domain workflows

Use a durable workflow/job mechanism selected after reviewing the schedulers and workers already in the API. Each step should be restartable, idempotent, observable, and tied to the initiating user and tenant.

Pilot in this order:

1. **Completed job → invoice draft:** use verified job parts, labour, services, and customer details; flag missing or conflicting data; require review before finalization or sending.
2. **Enquiry/job → quotation draft → booking proposal:** calculate prices and check availability using server-owned rules; require approval before sending a quote or confirming a booking. An accepted quote must not create duplicate jobs/bookings on retries.
3. **Job/booking state → customer communication draft:** use approved templates and consent/preferences; require review before dispatch during the pilot.

Let users review, edit, approve, reject, or request regeneration. Keep AI output separate from source-of-truth data, and show which records and rules informed each draft.

**Exit:** users can complete one end-to-end workflow with AI assistance; retries do not duplicate records or messages; all consequential side effects require and record the correct approval.

### Phase 5 — Build versioned trade knowledge

Start with curated, permissioned sources: TradeWorkDesk workflow rules, company-approved procedures, manufacturer/service materials, and applicable official compliance guidance. Store source, jurisdiction, effective/review date, and version; retrieve relevant passages with citations rather than treating model memory as authority.

Keep tenant facts (appliances, service history, prices, availability, customer preferences) in authorized APIs, not in a shared knowledge index. If a source is missing, outdated, or conflicting, the assistant must say so and defer. Do not have AI certify work, replace required checks, invent compliance obligations, or silently change safety-critical forms.

**Exit:** evaluated answers are grounded in retrievable sources, identify applicable dates/jurisdictions, and escalate uncertainty instead of fabricating trade or compliance guidance.

### Phase 6 — Make model providers replaceable

After defining baseline tasks and evaluations, add a small provider-neutral interface for the capabilities actually used (structured text generation first; embeddings or vision only when a pilot needs them). Keep provider SDKs behind adapters; domain services should depend on task/capability interfaces, not vendor-specific request types.

Run the same versioned evaluations against each provider for factuality, structured-output validity, trade grounding, latency, cost, and privacy requirements. Select providers by task, make fallback behavior explicit, and never silently switch models for a pending consequential action. Keep prompts, data minimization, retention, and provider configuration auditable.

**Exit:** a provider can be replaced for a pilot task without changing domain logic, and the replacement meets agreed quality, safety, privacy, and cost thresholds.

## Operational guardrails and measures

- **Security:** tenant-isolation and role tests for every tool and mutation; least-privilege tokens; no secrets in prompts or client code; rate limits and a per-tool/workflow kill switch.
- **Approvals:** measure approval/rejection/edit rates and verify that all required actions have an approval record bound to the exact payload.
- **Quality:** track unsupported claims, correction rate, successful workflow completion, escalation rate, latency, and cost per completed task. Review sampled outputs with trade specialists.
- **Reliability:** test retries, timeouts, duplicate requests, stale approvals, provider outages, and partial workflow failures.
- **Rollout:** internal read-only → selected pilot tenants → draft workflows → narrowly scoped opt-in automation for reversible low-risk actions. Do not enable financial or customer-commitment actions autonomously as a default.

## First execution slice

1. Complete the Phase 0 inventory for quotations, bookings, jobs, invoices, payments, and communications.
2. Choose two pilots: completed-job-to-invoice-draft and enquiry-to-booking-proposal. Keep sending/confirmation behind approval.
3. Produce the API/OpenAPI gap list and a domain-service boundary proposal for those pilots.
4. Define the approval payload, audit fields, and MCP identity/tenant mapping before implementing write-capable tools.
5. Deliver the first MCP release as read-only tools, then use pilot feedback to authorize draft creation.

The sequence is dependency-based rather than calendar-dated. Estimate phases after the API coverage and approval inventory are complete.
