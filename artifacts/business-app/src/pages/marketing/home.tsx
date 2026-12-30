import { Explorer, Estimate, Workflow } from "@/components/connected-desk";
import { trialAllowanceSummary } from "@/lib/addon-display";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import {
  organizationSchema,
  webSiteSchema,
  softwareApplicationSchema,
} from "@/lib/schema";
import { Button } from "@/components/ui/button";
import {
  Briefcase,
  Users,
  FileText,
  BarChart3,
  Shield,
  Smartphone,
  CheckCircle,
  ArrowRight,
  Star,
  Flame,
  Wrench,
  ClipboardCheck,
  Globe,
  Bot,
  Receipt,
} from "lucide-react";

const securityPillars = [
  {
    title: "Data Platform",
    body: "Customer, job, and form records are stored in managed UK/EU infrastructure with encryption at rest, strict access controls, and automated backups.",
  },
  {
    title: "Web Delivery",
    body: "The website and app are delivered over HTTPS/TLS through resilient edge delivery to protect sessions and keep pages fast and available.",
  },
  {
    title: "Application Runtime",
    body: "Core API services run in isolated containers with secure environment configuration, controlled deployments, and production monitoring.",
  },
];

const features = [
  {
    icon: Briefcase,
    title: "Job Management",
    desc: "Create, assign, and track jobs from first call to completion. See all work at a glance.",
  },
  {
    icon: Users,
    title: "Customer Records",
    desc: "Centralised database of customers, properties, and appliance histories. Find past work by customer or address.",
  },
  {
    icon: Receipt,
    title: "Quotes, Invoices & Expenses",
    desc: "Send quotes customers can accept online, take payments and import bank statements to track what you spend.",
  },
  {
    icon: FileText,
    title: "Digital Forms",
    desc: "Pre-built service records, breakdown reports, and commissioning forms. Keep the records alongside the job.",
  },
  {
    icon: ClipboardCheck,
    title: "Photos & Files",
    desc: "Attach photos and supporting documents to your jobs.",
  },
  {
    icon: BarChart3,
    title: "Reports & Analytics",
    desc: "Track revenue, job completion rates, and engineer productivity with built-in reporting.",
  },
  {
    icon: Shield,
    title: "Compliance Ready",
    desc: "Records organised by property and appliance. Ready for Gas Safe inspections at a moment's notice.",
  },
  {
    icon: Globe,
    title: "Your Own Website",
    desc: "Create service pages, connect a domain and receive enquiries through your website.",
  },
  {
    icon: Bot,
    title: "AI Assistant",
    desc: "Ask Claude or ChatGPT about your jobs, or have it draft quotes, bookings and emails for you to approve. In early access, on request.",
  },
];

interface Plan {
  id: string;
  name: string;
  monthly_price: number;
  per_user_price: number | null;
  max_users: number;
  is_popular: boolean;
}

function normalisePounds(raw: number): number {
  return raw > 500 ? raw / 100 : raw;
}

function fmtPounds(raw: number): string {
  const p = normalisePounds(raw);
  return p % 1 === 0 ? `£${p}` : `£${p.toFixed(2)}`;
}

export default function HomePage() {
  const { data: plans = [] } = useQuery<Plan[]>({
    queryKey: ["/api/platform/plans/public"],
    queryFn: () => fetch("/api/platform/plans/public").then((r) => r.json()),
    staleTime: 5 * 60 * 1000,
  });

  const bundlePlan = plans.find(
    (p) => p.id === "f7f16b0d-4c5f-45d7-bb8b-b0515c289f33",
  );

  return (
    <MarketingLayout>
      <SEOHead
        title="Job Management Software & Websites for UK Trades"
        description="Build a website and run your UK heating or plumbing business. Manage jobs, customers, digital forms, and compliance — built for gas, oil, heat pump engineers and plumbers. Start your 30-day free trial today."
        canonical={SITE_URL}
        schema={[
          organizationSchema(),
          webSiteSchema(),
          softwareApplicationSchema(
            bundlePlan ? Number(bundlePlan.monthly_price) : undefined,
          ),
        ]}
      />

      <section className="desk-hero">
        <div className="desk-wrap">
          <h1>
            Your website. Your jobs.
            <br />
            <em>Your business, together.</em>
          </h1>
          <p>
            Build a professional website, manage customers, schedule jobs and
            send invoices from one place.
          </p>
          <div className="desk-actions">
            <Link className="desk-btn" href="/register">
              Start free trial <ArrowRight size={18} />
            </Link>
            <a href="#explore">Explore the product ↓</a>
          </div>
          <small>
            30 days free · No card required
            {bundlePlan &&
              " · Then " + fmtPounds(bundlePlan.monthly_price) + "/month + VAT"}
          </small>
          <Explorer />
        </div>
      </section>
      <Workflow />
      {/* Website builder spotlight */}
      <section className="bg-slate-900 py-20 md:py-24 overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row items-center gap-12 lg:gap-16">
            <div className="flex-1 min-w-0">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-500/20 text-teal-400 text-sm font-medium mb-6">
                <Globe className="w-4 h-4" />
                Included in every plan
              </div>
              <h2 className="font-display text-3xl md:text-4xl font-bold text-white">
                Give your work a home online
              </h2>
              <p className="mt-4 text-lg text-slate-300 leading-relaxed">
                TradeWorkDesk includes a full website builder. Choose your
                pages, click &ldquo;Build My Website&rdquo; and get an
                SEO-optimised site with your own domain — no developer needed.
              </p>
              <ul className="mt-6 space-y-3">
                {[
                  "7 pre-built pages — Home, Services, How It Works, Projects, Reviews, Areas, Contact",
                  "Block-based editor — hero, FAQ, testimonials, gallery, case studies and more",
                  "Custom domain with automatic SSL",
                  "Structured data (LocalBusiness, FAQPage, BreadcrumbList) built in",
                  "Automatic XML sitemap and robots.txt",
                  "Upload and optimise images from within the editor",
                ].map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-3 text-sm text-slate-300"
                  >
                    <CheckCircle className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
                    {item}
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <Button asChild
                    size="lg"
                    className="bg-white hover:bg-slate-100 text-primary text-base px-8 h-12"
                  ><Link href="/register">
                    Start 30-Day Free Trial
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link></Button>
              </div>
            </div>
            <div className="flex-1 min-w-0 w-full space-y-5">
              {["classic", "minimal"].map((v, i) => (
                <figure key={v}>
                  <img
                    className="w-full rounded-lg"
                    loading="lazy"
                    width="1280"
                    height={i ? 440 : 640}
                    src={"/desk/" + v + ".webp"}
                    alt={
                      i
                        ? "Centred example plumbing homepage"
                        : "Split layout example heating homepage"
                    }
                  />
                  <figcaption className="mt-2 text-slate-200">
                    {i
                      ? "A quote request front and centre"
                      : "A service booking alongside your work"}
                  </figcaption>
                </figure>
              ))}
              <p className="text-sm text-slate-200">
                Example layouts using the website editor’s blocks. Add your own
                photos, services and contact details.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="desk-life">
        <div className="desk-wrap">
          <img
            src="/desk/engineer.webp"
            alt="Heating engineer checking a phone beside a boiler"
            width="1536"
            height="1024"
            loading="lazy"
          />
          <div>
            <h2>Your office goes with you.</h2>
            <p>
              Check the next address, look up a boiler’s service history and
              record the work while you’re on site.
            </p>
            <Link className="desk-btn" href="/features">
              See all features <ArrowRight size={18} />
            </Link>
          </div>
        </div>
      </section>
      <section className="bg-white py-20 md:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <h2 className="font-display text-3xl md:text-4xl font-bold text-slate-900">
              Built around your trade
            </h2>
            <p className="mt-4 text-lg text-slate-600">
              Purpose-built tools for gas, oil, heat pump engineers and plumbers
              across the UK.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {features.map((f) => (
              <div
                key={f.title}
                className="p-6 rounded-2xl border border-slate-200 hover:border-primary/30 hover:shadow-lg transition-all group"
              >
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                  <f.icon className="w-6 h-6 text-primary" />
                </div>
                <h3 className="font-display font-semibold text-lg text-slate-900">
                  {f.title}
                </h3>
                <p className="mt-2 text-slate-600 text-sm leading-relaxed">
                  {f.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-slate-50 py-16 md:py-20 border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Proudly UK Made
              </span>
            </div>
            <h2 className="font-display text-2xl md:text-3xl font-bold text-slate-900">
              Security and reliability built into every layer
            </h2>
            <p className="mt-3 text-slate-600">
              From data storage to web delivery and API operations, the platform
              is designed to protect records and keep services dependable.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {securityPillars.map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-slate-200 bg-white p-5"
              >
                <p className="font-semibold text-slate-900">{item.title}</p>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-5 text-xs text-slate-500">
            See our{" "}
            <Link className="underline" href="/privacy-policy">
              Privacy Policy
            </Link>{" "}
            for details.
          </p>
        </div>
      </section>

      <section className="bg-slate-50 py-20 md:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <h2 className="font-display text-3xl md:text-4xl font-bold text-slate-900">
              Simple, transparent pricing
            </h2>
            <p className="mt-4 text-lg text-slate-600">
              Job management and your business website together in one
              subscription.
            </p>
          </div>

          {bundlePlan?.per_user_price != null && <Estimate plan={bundlePlan} />}
          <div className="mt-8 text-center">
            <Button asChild
                variant="outline"
                className="border-primary text-primary hover:bg-primary/5"
              ><Link href="/pricing">
                See pricing details <ArrowRight className="w-4 h-4 ml-2" />
              </Link></Button>
          </div>
        </div>
      </section>

      <section className="desk-wrap desk-faq">
        <h2>Before you start</h2>
        <details>
          <summary>Do I need a payment card?</summary>
          <p>
            No. Try the software for 30 days before choosing whether to start
            paid billing. {trialAllowanceSummary}
          </p>
        </details>
        <details>
          <summary>Can I use my own domain?</summary>
          <p>
            Yes. Connect your domain to the website you build. Domain
            registration is a separate cost.
          </p>
        </details>
        <details>
          <summary>Can I use it with an AI assistant?</summary>
          <p>
            Yes, with Claude or ChatGPT, in early access. It can look things up and prepare
            quotes, invoices, bookings and emails, but nothing happens until you
            approve it.{" "}
            <a href="/features#ai-assistant" className="underline">
              See how it works
            </a>
            .
          </p>
        </details>
        <details>
          <summary>What costs extra?</summary>
          <p>
            Extra users and usage beyond the trial allowances cost more.{" "}
            <Link href="/pricing" className="underline">
              Check pricing and usage costs
            </Link>
            .
          </p>
        </details>
      </section>
      <section className="bg-primary py-16 md:py-20">
        <div className="max-w-3xl mx-auto px-4 text-center text-white">
          <h2 className="font-display text-3xl md:text-4xl font-bold">
            Ready to get started?
          </h2>
          <p className="mt-4 text-lg text-blue-100">
            Bring your website and job management together. Start your 30-day
            free trial today — no credit card required. You receive 10 SMS
            segments, 10 address lookups and 100 AI credits; further usage
            requires a paid credit package.
          </p>
          <Button asChild
              size="lg"
              className="mt-8 bg-white text-primary hover:bg-blue-50 text-base px-8 h-12"
            ><Link href="/register">
              Start 30-Day Free Trial
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link></Button>
        </div>
      </section>
    </MarketingLayout>
  );
}
