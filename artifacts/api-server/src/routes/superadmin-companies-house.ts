import { Router, type IRouter } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth";

const router: IRouter = Router();
const PAGE_SIZE = 50;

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
