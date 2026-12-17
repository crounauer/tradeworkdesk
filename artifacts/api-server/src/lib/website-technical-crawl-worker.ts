import { randomUUID } from "node:crypto";
import { databaseGuardedTask } from "./database-readiness";
import { supabaseAdmin } from "./supabase";
import { crawlTechnicalWebsite, type TechnicalCrawl } from "./website-technical-crawl";

const db = supabaseAdmin as any;
const POLL_MS = 5_000;
const LEASE_MS = 5 * 60_000;
let timer: NodeJS.Timeout | undefined;

type CrawlJob = {
  id: string;
  website_id: string;
  tenant_id: string;
  lock_token: string;
  status: "queued" | "running";
  pages_crawled: number;
  pages_discovered: number;
};

function assertSuccess(error: { message: string } | null, operation: string): void {
  if (error) throw new Error(`${operation}: ${error.message}`);
}

async function loadCrawlTargets(job: CrawlJob): Promise<{ domain: string; paths: string[]; adminRoutes: Record<string, string> }> {
  const [domains, pages, posts] = await Promise.all([
    db.from("website_domains").select("domain, is_primary, is_platform_subdomain")
      .eq("website_id", job.website_id).eq("tenant_id", job.tenant_id).eq("is_active", true),
    db.from("website_pages").select("id, slug, page_type")
      .eq("website_id", job.website_id).eq("tenant_id", job.tenant_id).eq("status", "published"),
    db.from("website_blog_posts").select("id, slug")
      .eq("website_id", job.website_id).eq("tenant_id", job.tenant_id).eq("status", "published"),
  ]);
  for (const [name, result] of Object.entries({ domains, pages, posts })) assertSuccess(result.error, `Load crawl ${name}`);
  const activeDomains = (domains.data || []) as Array<{ domain: string; is_primary: boolean; is_platform_subdomain: boolean | null }>;
  const customDomains = activeDomains.filter((item) => !item.is_platform_subdomain);
  const domain = (customDomains.find((item) => item.is_primary) || customDomains[0] || activeDomains.find((item) => item.is_primary) || activeDomains[0])?.domain;
  if (!domain) throw new Error("No active website domain is available");
  const pagesWithPaths = ((pages.data || []) as Array<{ id: string; slug: string; page_type: string }>)
    .map((page) => ({ path: page.page_type === "home" ? "/" : `/${String(page.slug || "").replace(/^\/+/, "")}`, fixHref: `/website/pages/${page.id}` }));
  const postsWithPaths = ((posts.data || []) as Array<{ id: string; slug: string }>)
    .map((post) => ({ path: `/blog/${String(post.slug || "").replace(/^\/+/, "")}`, fixHref: `/website/blog/${post.id}` }));
  const pageRecords = [...pagesWithPaths, ...postsWithPaths];
  const adminRoutes = Object.fromEntries(pageRecords.map(({ path, fixHref }) => [new URL(path, `https://${domain}`).href, fixHref]));
  return { domain, paths: [...new Set(["/", ...pageRecords.map((page) => page.path)])], adminRoutes };
}

async function completeJob(job: CrawlJob, result: TechnicalCrawl): Promise<void> {
  const { error } = await db.from("website_technical_crawl_jobs")
    .update({
      status: "succeeded", completed_at: new Date().toISOString(), result,
      pages_crawled: result.pagesCrawled, pages_discovered: result.pagesDiscovered,
      progress: 100, error: null, lock_token: null, locked_until: null,
    })
    .eq("id", job.id).eq("lock_token", job.lock_token);
  assertSuccess(error, "Complete technical crawl");
}

async function processClaimedJob(job: CrawlJob): Promise<void> {
  try {
    const target = await loadCrawlTargets(job);
    let lastProgress = 0;
    const result = await crawlTechnicalWebsite({
      domain: target.domain,
      knownPaths: target.paths,
      adminRoutes: target.adminRoutes,
      onProgress: async (pagesCrawled, pagesDiscovered) => {
        const progress = pagesDiscovered > 0 ? Math.min(99, Math.round(pagesCrawled / pagesDiscovered * 100)) : 0;
        if (progress === lastProgress && pagesCrawled === job.pages_crawled) return;
        lastProgress = progress;
        job.pages_crawled = pagesCrawled;
        job.pages_discovered = pagesDiscovered;
        const { error } = await db.from("website_technical_crawl_jobs")
          .update({ pages_crawled: pagesCrawled, pages_discovered: pagesDiscovered, progress })
          .eq("id", job.id).eq("lock_token", job.lock_token);
        assertSuccess(error, "Save technical crawl progress");
      },
    });
    await completeJob(job, result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const { error: saveError } = await db.from("website_technical_crawl_jobs")
      .update({
        status: "failed", completed_at: new Date().toISOString(), progress: 0,
        error: message.slice(0, 1000), lock_token: null, locked_until: null,
      })
      .eq("id", job.id).eq("lock_token", job.lock_token);
    assertSuccess(saveError, "Fail technical crawl");
  }
}

export async function runWebsiteTechnicalCrawlWorker(now = new Date(), websiteId?: string): Promise<void> {
  const token = randomUUID();
  let query = db.from("website_technical_crawl_jobs")
    .select("id, website_id, tenant_id, status, pages_crawled, pages_discovered")
    .in("status", ["queued", "running"]).or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`);
  if (websiteId) query = query.eq("website_id", websiteId);
  const { data: pending, error } = await query.order("requested_at").limit(1);
  assertSuccess(error, "Load queued technical crawl");
  if (!pending?.[0]) return;
  const candidate = pending[0] as Pick<CrawlJob, "id" | "website_id" | "tenant_id" | "status" | "pages_crawled" | "pages_discovered">;
  const { data: claimed, error: claimError } = await db.from("website_technical_crawl_jobs")
    .update({
      status: "running", started_at: now.toISOString(), lock_token: token,
      locked_until: new Date(now.getTime() + LEASE_MS).toISOString(), progress: 1,
    })
    .eq("id", candidate.id).in("status", ["queued", "running"])
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id, website_id, tenant_id, pages_crawled, pages_discovered, lock_token")
    .maybeSingle();
  assertSuccess(claimError, "Claim technical crawl");
  if (claimed) await processClaimedJob(claimed as CrawlJob);
}

export async function getWebsiteTechnicalCrawlForReport(
  websiteId: string,
  tenantId: string,
  now = new Date(),
): Promise<TechnicalCrawl> {
  const { data, error } = await db.rpc("request_website_technical_crawl", {
    p_website_id: websiteId,
    p_tenant_id: tenantId,
  });
  assertSuccess(error, "Request report technical crawl");
  const requested = Array.isArray(data) ? data[0] : data;
  if (!requested) throw new Error("Request report technical crawl: no job returned");
  if (requested.result) return requested.result as TechnicalCrawl;
  if (requested.mode === "queued") await runWebsiteTechnicalCrawlWorker(now, websiteId);

  const { data: job, error: loadError } = await db.from("website_technical_crawl_jobs")
    .select("result, status").eq("id", requested.id).eq("tenant_id", tenantId).maybeSingle();
  assertSuccess(loadError, "Load report technical crawl");
  if (job?.result) return job.result as TechnicalCrawl;
  return {
    status: "partial",
    crawledAt: now.toISOString(),
    startUrl: null,
    pagesCrawled: 0,
    pagesDiscovered: 0,
    truncated: false,
    errors: 0,
    warnings: 0,
    notices: 0,
    issues: [],
    crawlErrors: [job?.status === "running" ? "A technical crawl for this website was already in progress." : "The shared technical crawl job could not finish during report generation."],
    performance: {
      averageResponseMs: null,
      slowestResponseMs: null,
      coreWebVitals: "unavailable",
      note: "The crawl did not collect performance data.",
    },
  };
}

export function startWebsiteTechnicalCrawlWorker(): void {
  if (timer) return;
  const tick = databaseGuardedTask("website-technical-crawl", () => runWebsiteTechnicalCrawlWorker());
  timer = setInterval(() => { void tick(); }, POLL_MS);
  void tick();
}
