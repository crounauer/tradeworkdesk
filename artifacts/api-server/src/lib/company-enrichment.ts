import { supabaseAdmin } from "./supabase";
import { crawlCompanyWebsite, publicWebsiteUrl, type CrawlResult } from "./company-enrichment-crawl";

type SearchResult = { url: string; sourceUrl: string; title: string; description: string };
type Candidate = {
  source_id?: string;
  source_details?: Record<string, unknown>;
  website_url: string | null;
  search_url: string;
  search_title: string;
  search_description: string;
  contacts: CrawlResult["contacts"];
  pages: string[];
  scrape_error: string | null;
};
type Task = {
  task_id: string; token: string; company_number: string; company_name: string; registered_town: string | null;
  source: "brave" | "overture"; overture_import_id: string | null;
};

const EXCLUDED_SITES = [
  "facebook.com", "instagram.com", "linkedin.com", "youtube.com", "yell.com",
  "checkatrade.com", "trustatrader.com", "google.com", "google.co.uk", "gov.uk",
  "companieshouse.gov.uk", "company-information.service.gov.uk",
];

export async function searchCompanyWebsites(companyName: string, town: string | null, apiKey: string): Promise<SearchResult[]> {
  const search = new URL("https://api.search.brave.com/res/v1/web/search");
  search.searchParams.set("q", `"${companyName.replace(/"/g, "")}" ${town || ""} plumbing`.slice(0, 400));
  search.searchParams.set("country", "GB");
  search.searchParams.set("count", "10");
  search.searchParams.set("result_filter", "web");
  search.searchParams.set("text_decorations", "false");
  const response = await fetch(search, {
    headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Brave Search returned HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("type" in body) || body.type !== "search" ||
      !("query" in body) || !body.query || typeof body.query !== "object") {
    throw new Error("Brave Search returned an invalid response");
  }
  if (!("web" in body)) return [];
  const web = body.web;
  if (!web || typeof web !== "object" || !("results" in web) || !Array.isArray(web.results)) {
    throw new Error("Brave Search did not return a results list");
  }
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of web.results) {
    if (!item || typeof item !== "object" || typeof item.url !== "string") continue;
    try {
      const url = publicWebsiteUrl(item.url);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (EXCLUDED_SITES.some(site => host === site || host.endsWith(`.${site}`)) || seen.has(host)) continue;
      seen.add(host);
      results.push({
        url: `${url.origin}/`,
        sourceUrl: url.href,
        title: typeof item.title === "string" ? item.title.slice(0, 500) : "",
        description: typeof item.description === "string" ? item.description.slice(0, 1000) : "",
      });
      if (results.length === 3) break;
    } catch {
      // Search results can contain malformed or unsupported addresses.
    }
  }
  return results;
}

export async function enrichCompany(task: Task, apiKey: string): Promise<Candidate[]> {
  const results = await searchCompanyWebsites(task.company_name, task.registered_town, apiKey);
  const candidates: Candidate[] = [];
  for (const result of results) {
    const scraped = await crawlCompanyWebsite(result.url);
    candidates.push({
      website_url: result.url,
      search_url: result.sourceUrl,
      search_title: result.title,
      search_description: result.description,
      ...scraped,
    });
  }
  return candidates;
}

async function overtureMatches(task: Task): Promise<Candidate[]> {
  if (!task.overture_import_id) throw new Error("Overture import is missing");
  const candidates: Candidate[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseAdmin.from("overture_company_matches")
      .select("candidate").eq("import_id", task.overture_import_id).eq("company_number", task.company_number)
      .order("place_id").range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Could not load Overture matches: ${error.message}`);
    const rows = data || [];
    candidates.push(...rows.map(row => row.candidate as Candidate));
    if (rows.length < pageSize) return candidates;
  }
}

let workerBusy = false;
let workerStarted = false;

export async function runCompanyEnrichmentWorkerOnce(): Promise<boolean> {
  if (workerBusy) return false;
  workerBusy = true;
  let worked = false;
  try {
    const { data, error } = await supabaseAdmin.rpc("claim_company_enrichment_task_v2");
    if (error) throw new Error(`Could not claim enrichment task: ${error.message}`);
    const task = (data as Task[] | null)?.[0];
    if (!task) return false;
    worked = true;

    let candidates: Candidate[] = [];
    let taskError: string | null = null;
    try {
      if (task.source === "overture") {
        candidates = await overtureMatches(task);
      } else if (task.source === "brave") {
        const apiKey = process.env.BRAVE_SEARCH_API_KEY;
        if (!apiKey) throw new Error("Brave Search is not configured");
        candidates = await enrichCompany(task, apiKey);
      } else {
        throw new Error("Unknown enrichment source");
      }
    } catch (error) {
      taskError = error instanceof Error ? error.message : "Company search failed";
      console.error("[company-enrichment] Search failed:", taskError);
    }
    const result = await supabaseAdmin.rpc("finish_company_enrichment_task", {
      p_task_id: task.task_id,
      p_token: task.token,
      p_error: taskError,
      p_fatal: taskError !== null,
      p_candidates: candidates,
    });
    if (result.error || result.data !== true) {
      throw new Error(`Could not finish enrichment task: ${result.error?.message || "lease expired"}`);
    }
  } catch (error) {
    console.error("[company-enrichment] Worker error:", error instanceof Error ? error.message : error);
  } finally {
    workerBusy = false;
  }
  return worked;
}

export function startCompanyEnrichmentWorker(): void {
  if (workerStarted) return;
  workerStarted = true;
  const schedule = (delay: number) => {
    const timer = setTimeout(() => {
      void runCompanyEnrichmentWorkerOnce().then(worked => schedule(worked ? 5000 : 30_000));
    }, delay);
    timer.unref();
  };
  schedule(5000);
}
