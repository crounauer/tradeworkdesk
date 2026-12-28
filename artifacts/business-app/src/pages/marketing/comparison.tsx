import { Link, useParams } from "wouter";
import { ArrowRight, CheckCircle2, CircleHelp } from "lucide-react";
import { MarketingLayout } from "@/components/marketing-layout";
import { Button } from "@/components/ui/button";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema } from "@/lib/schema";

interface ComparisonRow {
  capability: string;
  tradeWorkDesk: string;
  alternative: string;
}

interface ComparisonConfig {
  slug: string;
  eyebrow: string;
  h1: string;
  title: string;
  description: string;
  summary: string;
  criteria: string[];
  rows: ComparisonRow[];
  productLink: { href: string; label: string };
}

const comparisons: Record<string, ComparisonConfig> = {
  "tradeworkdesk-vs-spreadsheets": {
    slug: "tradeworkdesk-vs-spreadsheets",
    eyebrow: "TradeWorkDesk vs spreadsheets",
    h1: "TradeWorkDesk or spreadsheets for a heating business?",
    title: "TradeWorkDesk vs Spreadsheets for Heating Businesses",
    description: "A practical comparison of spreadsheets and TradeWorkDesk for customers, jobs, service records, quoting, invoicing and recurring boiler-service work.",
    summary: "Spreadsheets are flexible and low-cost, but every connected workflow has to be designed and maintained by the business. TradeWorkDesk is suited to teams that want one structured record from enquiry through job completion and follow-up.",
    criteria: [
      "Which system is the source of truth for customers, properties and appliances?",
      "How many times does the office re-key a customer, quote or job?",
      "Can an engineer access the latest service history while on site?",
      "Can you identify overdue recurring work without maintaining another report?",
      "How will you control user access and retain the audit trail as the team grows?",
    ],
    rows: [
      {
        capability: "Customer, property and appliance structure",
        tradeWorkDesk: "Linked records are part of the product workflow.",
        alternative: "Possible, but the structure, validation and links must be designed manually.",
      },
      {
        capability: "Job assignment and status",
        tradeWorkDesk: "Jobs can be assigned and moved through operational states.",
        alternative: "Requires shared tabs, manual ownership and careful version control.",
      },
      {
        capability: "Service and compliance records",
        tradeWorkDesk: "Trade-specific records are attached to the job and property history.",
        alternative: "Documents and photos often remain in separate folders or links.",
      },
      {
        capability: "Quote to job to invoice",
        tradeWorkDesk: "Accepted work can remain connected to the customer and job.",
        alternative: "Usually requires separate documents and repeated data entry.",
      },
      {
        capability: "Mobile team access",
        tradeWorkDesk: "Browser-based workflow for office and field users.",
        alternative: "Usability depends on the spreadsheet, device and workbook design.",
      },
    ],
    productLink: { href: "/job-management-software-heating-engineers", label: "Explore heating engineer job management" },
  },
  "tradeworkdesk-vs-generic-field-service-software": {
    slug: "tradeworkdesk-vs-generic-field-service-software",
    eyebrow: "Purpose-built vs generic software",
    h1: "How to compare TradeWorkDesk with generic field-service software",
    title: "TradeWorkDesk vs Generic Field Service Software",
    description: "Compare purpose-built heating software with generic field-service platforms using a verifiable checklist for compliance forms, appliance history, migration and team workflows.",
    summary: "This comparison does not assume that every generic platform lacks a feature. It gives buyers the questions and product evidence to verify before deciding. TradeWorkDesk's differentiator is the connected heating workflow and the trade records included in that workflow.",
    criteria: [
      "Which gas, oil, heat-pump and plumbing records are available without building templates?",
      "Can every record link to a customer, property, appliance and job?",
      "Does the proposed system keep quote, schedule, form and invoice data connected?",
      "What needs to be configured, imported or paid for separately?",
      "Can the vendor demonstrate the complete workflow with sample heating-business data?",
    ],
    rows: [
      {
        capability: "Trade-specific form workflow",
        tradeWorkDesk: "Gas, oil, heat-pump and plumbing workflows are product areas, not separate documents.",
        alternative: "Ask for a live demonstration of the exact form and record path you need.",
      },
      {
        capability: "Customer, property and appliance history",
        tradeWorkDesk: "Records are organised around the customer, property and appliance.",
        alternative: "Confirm whether appliance-level history is native or requires custom fields.",
      },
      {
        capability: "Boiler-service and landlord follow-up",
        tradeWorkDesk: "Service, property and job records can support recurring maintenance workflows.",
        alternative: "Verify recurring-job logic, reminders and overdue reporting with your use case.",
      },
      {
        capability: "Implementation and migration",
        tradeWorkDesk: "Start with current customers, open jobs and active service dates before historical records.",
        alternative: "Request sample import formats, migration limits and implementation responsibilities in writing.",
      },
      {
        capability: "Commercial terms",
        tradeWorkDesk: "Current public pricing is shown on the pricing page.",
        alternative: "Compare the total first-year cost, including users, add-ons, forms and implementation.",
      },
    ],
    productLink: { href: "/gas-engineer-software", label: "Explore the gas engineer workflow" },
  },
};

export default function ComparisonPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const config = comparisons[slug];
  if (!config) return null;

  return (
    <MarketingLayout>
      <SEOHead
        title={config.title}
        description={config.description}
        canonical={`${SITE_URL}/compare/${config.slug}`}
        schema={[
          breadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: "Comparisons", url: `${SITE_URL}/alternatives` },
            { name: config.title, url: `${SITE_URL}/compare/${config.slug}` },
          ]),
          {
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: config.title,
            description: config.description,
            itemListElement: config.rows.map((row, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: row.capability,
            })),
          },
        ]}
      />

      <section className="bg-gradient-to-br from-slate-50 to-white py-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary">{config.eyebrow}</p>
          <h1 className="font-display text-4xl md:text-5xl font-bold text-slate-900 mt-4 max-w-4xl">{config.h1}</h1>
          <p className="mt-6 text-lg leading-relaxed text-slate-600 max-w-3xl">{config.summary}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild><Link href="/register">Start 30-Day Free Trial <ArrowRight className="ml-2 w-4 h-4" /></Link></Button>
            <Button asChild variant="outline"><Link href="/pricing">View current pricing</Link></Button>
          </div>
        </div>
      </section>

      <section className="py-16 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-slate-900">Questions to resolve during evaluation</h2>
          <div className="grid md:grid-cols-2 gap-4 mt-8">
            {config.criteria.map((criterion) => (
              <div key={criterion} className="flex gap-3 rounded-xl border border-slate-200 p-5">
                <CircleHelp className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <p className="text-sm text-slate-700">{criterion}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-16 bg-slate-50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-slate-900">Capability comparison</h2>
          <p className="mt-3 text-slate-600 max-w-3xl">
            The TradeWorkDesk column reflects the workflows implemented in this product. Verify every alternative with its
            current vendor documentation and a live demonstration before purchase.
          </p>
          <div className="mt-8 overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="desk-comparison w-full" aria-label="Capability comparison">
              <thead className="bg-slate-100 text-left">
                <tr>
                  <th className="p-4 font-semibold">Capability</th>
                  <th className="p-4 font-semibold text-primary">TradeWorkDesk</th>
                  <th className="p-4 font-semibold">Alternative to verify</th>
                </tr>
              </thead>
              <tbody>
                {config.rows.map((row) => (
                  <tr key={row.capability} className="border-t border-slate-200 align-top">
                    <th scope="row" className="p-4 font-semibold text-left text-slate-900">{row.capability}</th>
                    <td className="p-4 text-sm text-slate-700"><span className="desk-col" aria-hidden="true">TradeWorkDesk</span><CheckCircle2 className="inline w-4 h-4 text-emerald-600 mr-2" />{row.tradeWorkDesk}</td>
                    <td className="p-4 text-sm text-slate-600"><span className="desk-col" aria-hidden="true">Alternative to verify</span>{row.alternative}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-8">
            <Link href={config.productLink.href} className="inline-flex items-center gap-2 text-primary font-medium hover:underline">
              {config.productLink.label}<ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
