import { futureStorageOffer, salesPause, trialAllowanceSummary } from "@/lib/addon-display";
import {Estimate} from "@/components/connected-desk";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema, faqSchema } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import { CheckCircle, ArrowRight, Loader2 } from "lucide-react";

interface Plan {
  id: string;
  name: string;
  description: string | null;
  monthly_price: number;
  annual_price: number;
  per_user_price: number | null;
  max_users: number;
  is_popular: boolean;
  is_legacy: boolean;
  sort_order: number;
}

// Prices from the DB are stored as pence (integers) or pounds (floats) —
// handle both: if > 500 treat as pence, otherwise treat as pounds.
function normalisePounds(raw: number): number {
  return raw > 500 ? raw / 100 : raw;
}

const CURRENCY = "\u00A3";

function fmtPounds(raw: number): string {
  const p = normalisePounds(raw);
  return CURRENCY + (p % 1 === 0 ? String(p) : p.toFixed(2));
}

const JOB_FEATURES = [
  "Unlimited jobs & job types",
  "Gas, oil & heat pump service records",
  "Customer & property management",
  "Quotes, invoices & payment tracking",
  "Expenses & bank statement import",
  "Customer portal",
  "Appointment & annual service reminder emails",
  "Scheduling with clash and leave checks",
  "Online booking & enquiry tracking",
  "Team management & job assignment",
  "Parts & service catalogue",
  "Compliance forms & combustion analysis",
  "Shopping lists and Community access",
  "Job photos with storage included",
  "Report export (PDF & CSV)",
  "Social media post scheduling",
  "Advanced analytics dashboard",
];

const WEBSITE_FEATURES = [
  "Drag-and-drop website builder",
  "Custom domain connection (e.g. yoursite.co.uk)",
  "Free platform subdomain, instant setup",
  "SEO-optimised pages & sitemap",
  "Contact & quote forms",
  "Auto-create job enquiry from every form submission",
  "Blog and article publishing",
  "Photo gallery & project showcase",
  "Google reviews & testimonials",
  "Services, FAQ & process pages",
  "Google Analytics integration",
  "Mobile-responsive on every device",
];

function buildFaqs(plan: Plan | undefined) {
  const base = plan ? fmtPounds(plan.monthly_price) : CURRENCY + "17.50";
  const perUserRaw = plan?.per_user_price != null ? normalisePounds(plan.per_user_price) : 2;
  const perUser = CURRENCY + perUserRaw;
  const maxUsers = plan?.max_users ?? 2;
  const exampleTeam = maxUsers + 3;
  const baseRaw = plan ? normalisePounds(plan.monthly_price) : 17.50;
  const examplePrice = fmtPounds(baseRaw + 3 * perUserRaw);

  return [
    {
      question: "Is there a free trial?",
      answer: "Yes. Every account starts with a 30-day trial. No credit card is required. " + trialAllowanceSummary,
    },
    {
      question: "How does per-user billing work?",
      answer: "The " + base + "/month plan includes " + maxUsers + " users (e.g. an admin and one engineer). Each additional user is " + perUser + "/month. So a team of " + exampleTeam + " would be " + base + " + (3 x " + perUser + ") = " + examplePrice + "/month.",
    },
    {
      question: "Can I add engineers mid-month?",
      answer: "Yes. Add users at any time and we'll charge a prorated amount for the remainder of the billing period.",
    },
    {
      question: "Can my subscription price increase?",
      answer: "Your base subscription and additional-user prices are fixed for the first 12 months. After that, each may increase by up to £2 per month once a year. We will give you at least 30 days' notice before an increase; you can cancel before it takes effect.",
    },
    {
      question: "Is there a contract or commitment?",
      answer: "No. It's month-to-month with no long-term commitment. Cancel any time and your account stays active until the end of your billing period.",
    },
    {
      question: "What payment methods do you accept?",
      answer: "Paid checkout is currently unavailable. You can start your free trial without a card.",
    },
    {
      question: "What happens to my data if I cancel?",
      answer: "Your data is retained for 30 days after cancellation, during which you can export everything. After 30 days, data is securely deleted in line with GDPR.",
    },
    {
      question: "Is my data secure?",
      answer: "TradeWorkDesk uses managed cloud services for data storage, authentication and hosting. Our API and website renderer run in London, and we use HTTPS and infrastructure monitoring to help protect the service.",
    },
    {
      question: "How do you protect reliability and recovery?",
      answer: "We run daily backups and monitor service health. If an issue occurs, we have procedures to help restore service and recover supported data. Recovery depends on the nature of the issue.",
    },
    {
      question: "Does the website builder cost extra?",
      answer: "No. The website builder is included with job management. You can connect your own domain and manage your website from within the app. Domain registration is separate.",
    },
    {
      question: "Can I use my own domain for the website?",
      answer: "Yes. You can connect any domain you own. We also provide a free platform subdomain (e.g. yourbusiness.tradeworkdesk.co.uk) that is active instantly while you set up your custom domain.",
    },
  ];
}

function buildTeamExamples(plan: Plan | undefined) {
  if (!plan) {
    return [
      { label: "1\u20132 users", price: CURRENCY + "17.50/mo" },
      { label: "3 users", price: CURRENCY + "19.50/mo" },
      { label: "5 users", price: CURRENCY + "23.50/mo" },
      { label: "10 users", price: CURRENCY + "33.50/mo" },
    ];
  }
  const base = normalisePounds(plan.monthly_price);
  // Use the configured additional-user price.
  const perUser = plan.per_user_price != null ? normalisePounds(plan.per_user_price) : 2;
  const maxU = plan.max_users ?? 2;
  const sizes = [maxU, maxU + 1, maxU + 3, maxU + 8];
  return sizes.map((n, i) => ({
    label: i === 0 ? "1\u2013" + n + " users" : n + " users",
    price: fmtPounds(base + Math.max(0, n - maxU) * perUser) + "/mo",
  }));
}

export default function PricingPage() {
  const { data: plans = [], isLoading: plansLoading, isError } = useQuery<Plan[]>({
    queryKey: ["/api/platform/plans/public"],
    queryFn: async () => {
      const response = await fetch("/api/platform/plans/public");
      if (!response.ok) throw new Error("Unable to load pricing");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  // Identify plans by name pattern (robust to price changes)
  const bundlePlan = plans.find((p) => p.id === "f7f16b0d-4c5f-45d7-bb8b-b0515c289f33" && p.per_user_price != null);

  // For FAQ / team examples use bundle if available, else job plan
  const faqs = bundlePlan ? buildFaqs(bundlePlan) : [];
  const teamExamples = buildTeamExamples(bundlePlan);

  function planCard(plan: Plan | undefined, fallbackName: string, fallbackDesc: string, features: string[], accent: boolean, badge?: string) {
    const price    = plan ? fmtPounds(plan.monthly_price) : null;
    const perUser  = plan?.per_user_price ? fmtPounds(plan.per_user_price) : null;
    const maxUsers = plan?.max_users ?? 2;
    return (
      <div className={"relative rounded-2xl border-2 p-8 flex flex-col " + (accent ? "border-primary bg-primary text-white shadow-none" : "border-slate-200 bg-white text-slate-900")}>
        {badge && (
          <span className={"absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full text-xs font-bold " + (accent ? "bg-amber-400 text-amber-900" : "bg-primary text-white")}>
            {badge}
          </span>
        )}
        <div className="flex-1">
          <h3 className={"font-display text-2xl font-bold " + (accent ? "text-white" : "text-slate-900")}>
            {plan?.name ?? fallbackName}
          </h3>
          <p className={"mt-1.5 text-sm " + (accent ? "text-blue-100" : "text-slate-500")}>
            {plan?.description ?? fallbackDesc}
          </p>
          {price ? (
            <div className="mt-5 flex items-end gap-1.5">
              <span className={"font-display text-5xl font-bold " + (accent ? "text-white" : "text-slate-900")}>{price}</span>
              <div className={"pb-1 text-sm " + (accent ? "text-white" : "text-slate-500")}>
                <div>/month</div>
                <div>incl. {maxUsers} users</div>
              </div>
            </div>
          ) : (
            <div className="mt-5">
              <span className={"font-display text-3xl font-bold " + (accent ? "text-white" : "text-slate-900")}>Loading…</span>
            </div>
          )}
          {perUser && (
            <p className={"mt-1 text-xs " + (accent ? "text-white" : "text-slate-400")}>
              + {perUser}/month per additional user
            </p>
          )}
          <ul className={"mt-6 space-y-2 " + (accent ? "" : "")}>
            {features.map((f) => (
              <li key={f} className={"flex items-start gap-2.5 text-sm " + (accent ? "text-blue-50" : "text-slate-700")}>
                <CheckCircle className={"w-4 h-4 shrink-0 mt-0.5 " + (accent ? "text-white" : "text-primary")} />
                {f}
              </li>
            ))}
          </ul>
        </div>
        <Button asChild className={"w-full mt-8 font-semibold text-sm py-5 " + (accent ? "bg-white text-primary hover:bg-blue-50" : "bg-primary text-white hover:bg-primary/90")}><Link href="/register">
            Start 30-Day Free Trial
            <ArrowRight className="w-4 h-4 ml-2" />
          </Link></Button>
      </div>
    );
  }

  return (
    <MarketingLayout>
      <SEOHead
        title="Pricing — Website and job management together"
        description="Job management and a trade website together in one monthly subscription, including two users."
        canonical={`${SITE_URL}/pricing`}
        schema={[
          breadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: "Pricing", url: `${SITE_URL}/pricing` },
          ]),
          faqSchema(faqs),
        ]}
      />

      {/* Hero */}
      <section className="bg-gradient-to-br from-slate-50 to-white py-16 md:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-block px-3 py-1 text-xs font-semibold bg-primary/10 text-primary rounded-full mb-4">
            Simple pricing
          </span>
          <h1 className="desk-pricing-title font-display text-4xl md:text-5xl font-bold text-slate-900">
            Your website and jobs, one price.
          </h1>
          <p className="mt-4 text-lg text-slate-600 max-w-2xl mx-auto">
            Job management and your business website together, with two users included.
          </p>
        </div>
      </section>

      {/* Plan cards */}
      <section className="bg-white py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          {plansLoading ? (
            <div role="status" aria-label="Loading subscription price" className="flex justify-center py-20 min-h-[540px]">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </div>
          ) : isError || !bundlePlan ? (
            <p className="text-center text-destructive">Pricing is currently unavailable. Please try again later.</p>
          ) : (
            <div className="desk-price">
              <Estimate plan={bundlePlan}/>
              {planCard(
                bundlePlan,
                "TradeWorkDesk",
                "Job management and your business website together.",
                [...JOB_FEATURES, ...WEBSITE_FEATURES],
                true,
              )}
            </div>
          )}

          <section aria-labelledby="package-heading" className="mt-10 grid gap-5 border-y border-slate-300 py-8 md:grid-cols-2 md:gap-10">
            <div>
              <h2 id="package-heading" className="text-2xl font-bold text-slate-950">Included with your subscription</h2>
              <p className="mt-3 text-slate-700">Create shopping lists, join Community discussions and attach photos to jobs without a separate subscription.</p>
              <p className="mt-2 text-sm text-slate-700">{futureStorageOffer}</p>
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-slate-800">
                <p className="font-semibold text-slate-950">Free-trial usage allowances</p>
                <p className="mt-1">{trialAllowanceSummary}</p>
              </div>
            </div>
            <div>
              <h3 className="text-xl font-semibold text-slate-950">Optional extras</h3>
              <p className="mt-3 text-slate-700">SMS messaging, UK address lookups and AI Helper use prepaid credits. Extra Photo Storage adds capacity to your account.</p>
              <p className="mt-2 text-sm font-semibold text-slate-900">{salesPause}</p>
            </div>
          </section>

          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
            <h3 className="font-semibold text-slate-900">We never take a cut of your customer payments.</h3>
            <p className="mt-2 text-sm text-slate-600">You only pay Stripe's standard card fees.</p>
          </div>

          {/* Per-seat explainer */}
          {bundlePlan && <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
            <h3 className="font-semibold text-slate-900 mb-3">Growing team?</h3>
            <div className="flex flex-wrap justify-center gap-4 text-sm text-slate-600">
              {teamExamples.map((ex) => (
                <span key={ex.label} className="rounded-lg bg-white border border-slate-200 px-4 py-2">
                  {ex.label} &nbsp;→&nbsp; <strong>{ex.price}</strong>
                </span>
              ))}
            </div>
            <p className="mt-4 text-xs text-slate-500">
              All prices exclude VAT. Extra users are billed pro-rata if added mid-month.
              Domain registration and payment processing may cost extra.
            </p>
          </div>}
        </div>
      </section>

      {/* FAQ */}
      <section className="bg-slate-50 py-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-slate-900 text-center mb-12">
            Frequently Asked Questions
          </h2>
          <div className="space-y-6">
            {faqs.map((faq) => (
              <div key={faq.question} className="bg-white rounded-xl p-6 border border-slate-200">
                <h3 className="font-display font-semibold text-slate-900">{faq.question}</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{faq.answer}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}

