import { getSiteByDomain } from "@/lib/api";
import { getRequestDomain } from "@/lib/request-domain";

export async function GET() {
  const domain = await getRequestDomain();
  const site = await getSiteByDomain(domain);

  if (!site || site.website.status !== "published") {
    return new Response("Not Found", { status: 404 });
  }

  const content = typeof site.website.llms_txt === "string"
    ? site.website.llms_txt
    : "";

  return new Response(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
      "X-Robots-Tag": "noindex",
    },
  });
}
