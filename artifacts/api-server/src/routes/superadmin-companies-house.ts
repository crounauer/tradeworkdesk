import { Router, type IRouter } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireSuperAdmin, type AuthenticatedRequest } from "../middlewares/auth";

const router: IRouter = Router();
const PAGE_SIZE = 50;

router.get("/platform/companies-house-enrichment/overture-import", requireAuth, requireSuperAdmin, async (_req, res): Promise<void> => {
  const [job, worker] = await Promise.all([
    supabaseAdmin.from("overture_extraction_jobs")
      .select("id, status, progress, matches_count, error, created_at, finished_at")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("overture_extraction_worker").select("last_seen_at").eq("id", true).maybeSingle(),
  ]);
  if (job.error || worker.error) {
    console.error("[overture-extraction] Failed to load status:", job.error?.message || worker.error?.message);
    res.status(500).json({ error: "Could not load Overture extraction status" });
    return;
  }
  const lastSeen = worker.data?.last_seen_at ? Date.parse(worker.data.last_seen_at) : NaN;
  res.set("Cache-Control", "private, no-store");
  res.json({ job: job.data, worker_online: Number.isFinite(lastSeen) && Date.now() - lastSeen < 90_000 });
});

router.post("/platform/companies-house-enrichment/overture-import", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: "Authenticated user required" });
    return;
  }
  const { data, error } = await supabaseAdmin.rpc("request_overture_extraction", { p_requested_by: req.userId });
  if (error) {
    if (error.code === "23505") {
      res.status(409).json({ error: "An Overture extraction is already queued or running." });
      return;
    }
    console.error("[overture-extraction] Failed to queue extraction:", error.message);
    res.status(500).json({ error: "Could not queue Overture extraction" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.status(201).json({ id: data });
});

router.get("/platform/companies-house-enrichment/job", requireAuth, requireSuperAdmin, async (_req, res): Promise<void> => {
  const { data: job, error } = await supabaseAdmin.from("company_enrichment_jobs")
    .select("id, source, status, total, error, created_at, finished_at")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    console.error("[company-enrichment] Failed to load job:", error.message);
    res.status(500).json({ error: "Could not load enrichment pilot" });
    return;
  }
  const snapshot = await supabaseAdmin.from("overture_company_imports")
    .select("release, completed_at").eq("status", "completed")
    .order("completed_at", { ascending: false }).limit(1).maybeSingle();
  if (snapshot.error) {
    console.error("[company-enrichment] Failed to load Overture import:", snapshot.error.message);
    res.status(500).json({ error: "Could not load Overture import status" });
    return;
  }
  if (!job) {
    res.set("Cache-Control", "private, no-store");
    res.json({ job: null, configured: Boolean(process.env.BRAVE_SEARCH_API_KEY), overture: snapshot.data });
    return;
  }
  const tasks = await supabaseAdmin.from("company_enrichment_tasks").select("status, error").eq("job_id", job.id);
  if (tasks.error) {
    console.error("[company-enrichment] Failed to load tasks:", tasks.error.message);
    res.status(500).json({ error: "Could not load enrichment progress" });
    return;
  }
  const rows = tasks.data || [];
  res.set("Cache-Control", "private, no-store");
  res.json({
    configured: Boolean(process.env.BRAVE_SEARCH_API_KEY),
    overture: snapshot.data,
    job: {
      ...job,
      completed: rows.filter((row: { status: string }) => row.status === "completed").length,
      failed: rows.filter((row: { status: string }) => row.status === "failed").length,
    },
  });
});

router.post("/platform/companies-house-enrichment/job", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res): Promise<void> => {
  const source = req.body?.source ?? "brave";
  if (source !== "brave" && source !== "overture") {
    res.status(400).json({ error: "Invalid enrichment source" });
    return;
  }
  if (source === "brave" && !process.env.BRAVE_SEARCH_API_KEY) {
    res.status(503).json({ error: "Brave Search is not configured. Set BRAVE_SEARCH_API_KEY on the API server." });
    return;
  }
  if (!req.userId) {
    res.status(401).json({ error: "Authenticated user required" });
    return;
  }
  const { data, error } = await supabaseAdmin.rpc("create_company_enrichment_job", { p_requested_by: req.userId, p_limit: 100, p_source: source });
  if (error) {
    if (error.code === "23505") {
      res.status(409).json({ error: "An enrichment pilot is already running." });
      return;
    }
    if (source === "overture" && error.message.includes("No completed Overture import")) {
      res.status(409).json({ error: "Import an Overture snapshot before starting a pilot." });
      return;
    }
    console.error("[company-enrichment] Failed to start job:", error.message);
    res.status(500).json({ error: "Could not start enrichment pilot" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.status(201).json({ id: data });
});

router.get("/platform/companies-house-enrichment/candidates", requireAuth, requireSuperAdmin, async (req, res): Promise<void> => {
  const { status, page } = req.query;
  if ((status !== undefined && (typeof status !== "string" || !["pending", "approved", "rejected"].includes(status))) ||
      (page !== undefined && (typeof page !== "string" || !/^\d{1,5}$/.test(page)))) {
    res.status(400).json({ error: "Invalid status or page" });
    return;
  }
  const pageNumber = page === undefined ? 0 : Number(page);
  const { data, error, count } = await supabaseAdmin.from("company_enrichment_candidates")
    .select("id, company_number, source, source_id, source_details, website_url, search_url, search_title, search_description, contacts, pages, scrape_error, status, created_at, reviewed_at, companies_house_businesses(company_name, registered_town, registered_postcode)", { count: "exact" })
    .eq("status", status || "pending")
    .order("created_at", { ascending: false }).order("id")
    .range(pageNumber * PAGE_SIZE, pageNumber * PAGE_SIZE + PAGE_SIZE - 1);
  if (error || count === null) {
    console.error("[company-enrichment] Failed to load candidates:", error?.message || "Missing result count");
    res.status(500).json({ error: "Could not load enrichment candidates" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.json({ candidates: data, total: count, page: pageNumber, pageSize: PAGE_SIZE });
});

router.patch("/platform/companies-house-enrichment/candidates/:id", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const { status, expected_status: expectedStatus } = req.body || {};
  const statuses = ["pending", "approved", "rejected"];
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      typeof status !== "string" || !statuses.includes(status) || typeof expectedStatus !== "string" ||
      !statuses.includes(expectedStatus) || status === expectedStatus) {
    res.status(400).json({ error: "Invalid review request" });
    return;
  }
  if (!req.userId) {
    res.status(401).json({ error: "Authenticated user required" });
    return;
  }
  const { data, error } = await supabaseAdmin.from("company_enrichment_candidates")
    .update({
      status,
      reviewed_by: status === "pending" ? null : req.userId,
      reviewed_at: status === "pending" ? null : new Date().toISOString(),
    })
    .eq("id", id).eq("status", expectedStatus).select("id, status").maybeSingle();
  if (error) {
    console.error("[company-enrichment] Failed to review candidate:", error.message);
    res.status(500).json({ error: "Could not save review" });
    return;
  }
  if (!data) {
    res.status(409).json({ error: "Candidate was changed or no longer exists. Refresh and try again." });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.json(data);
});

router.get("/platform/companies-house", requireAuth, requireSuperAdmin, async (req, res): Promise<void> => {
  const search = req.query.search;
  const pageParam = req.query.page;
  if ((search !== undefined && (typeof search !== "string" || search.length > 100)) ||
      (pageParam !== undefined && (typeof pageParam !== "string" || !/^\d{1,5}$/.test(pageParam)))) {
    res.status(400).json({ error: "Invalid search or page" });
    return;
  }
  const page = pageParam === undefined ? 0 : Number(pageParam);
  const term = typeof search === "string" ? search.trim() : "";
  let query = supabaseAdmin
    .from("companies_house_businesses")
    .select("company_number, company_name, company_status, registered_address_line1, registered_address_line2, registered_town, registered_county, registered_country, registered_postcode", { count: "exact" })
    .order("company_name")
    .order("company_number")
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

  if (term) {
    const pattern = `"%${term.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}%"`;
    query = query.or(["company_name", "company_number", "registered_town", "registered_postcode"]
      .map(column => `${column}.ilike.${pattern}`).join(","));
  }
  const { data, error, count } = await query;
  if (error || count === null) {
    console.error("[companies-house] Failed to load businesses:", error?.message || "Missing result count");
    res.status(500).json({ error: "Failed to load Companies House records" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.json({ businesses: data, total: count, page, pageSize: PAGE_SIZE });
});

router.get("/platform/companies-house/:number", requireAuth, requireSuperAdmin, async (req, res): Promise<void> => {
  const { number } = req.params;
  if (typeof number !== "string" || !/^[A-Za-z0-9]{1,20}$/.test(number)) {
    res.status(400).json({ error: "Invalid company number" });
    return;
  }
  const { data, error } = await supabaseAdmin
    .from("companies_house_businesses")
    .select("company_number, company_name, source_data, imported_at")
    .eq("company_number", number.toUpperCase())
    .maybeSingle();
  if (error) {
    console.error("[companies-house] Failed to load business:", error.message);
    res.status(500).json({ error: "Failed to load Companies House record" });
    return;
  }
  if (!data) {
    res.status(404).json({ error: "Companies House record not found" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.json(data);
});

export default router;
