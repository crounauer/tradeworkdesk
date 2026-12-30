import { Link } from "wouter";
import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema, softwareApplicationSchema } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import {
  Briefcase, Users, FileText, BarChart3, Shield, Smartphone,
  ClipboardCheck, Camera, Wifi, Wrench, Building2, ArrowRight,
  CheckCircle, Flame, Droplets, ThermometerSun, Globe, Search, ClipboardList, Lock,
  CalendarCheck, Receipt, Wallet, Bell, Share2
} from "lucide-react";

const featureGroups = [
  {
    title: "Job Management",
    icon: Briefcase,
    description: "Create, schedule and manage jobs in one place.",
    items: [
      "Create and assign jobs to engineers",
      "Update and view job status",
      "Schedule jobs and additional visits",
      "Attach notes, photos, and files to jobs",
      "Filter jobs by status, type and priority",
      "Record completed work and follow-up details",
    ],
  },
  {
    title: "Enquiries & Online Booking",
    icon: CalendarCheck,
    description: "Catch new work and turn it into booked jobs.",
    items: [
      "Website forms create enquiries automatically, with spam filtering",
      "Email customers from the enquiry and keep a record of what you sent",
      "Online booking that shows customers your free appointment times",
      "Confirm bookings yourself or automatically",
      "Turn an enquiry into a quote or a job",
    ],
  },
  {
    title: "Customer & Property Records",
    icon: Users,
    description: "Keep customer, property and appliance records together.",
    items: [
      "Customer profiles with contact details",
      "Multiple properties per customer (ideal for landlords)",
      "Appliance records with make and model",
      "View recent jobs for an appliance",
      "Property notes for access and parking",
      "Import customers from a CSV file and merge duplicates",
    ],
  },
  {
    title: "Quotes, Invoices & Payments",
    icon: Receipt,
    description: "Go from quote to paid without typing it all twice.",
    items: [
      "Customers can accept a quote from a link in the email",
      "Turn an accepted quote into a job or an invoice",
      "Build an invoice from the time, parts and services on a job",
      "Take card payments with Stripe or bank payments with GoCardless",
      "Record part payments and add discounts",
      "Email a payment reminder for an unpaid invoice",
    ],
  },
  {
    title: "Expenses",
    icon: Wallet,
    description: "Keep track of what you spend, ready for year end.",
    items: [
      "Import bank statements as CSV or PDF",
      "Attach receipts to each expense",
      "Sort expenses into categories, with rules that remember your suppliers",
      "See the VAT you can reclaim",
      "Export a financial year for your accountant",
    ],
  },
  {
    title: "Customer Portal & Reminders",
    icon: Bell,
    description: "Keep customers informed without picking up the phone.",
    items: [
      "Customers can see appointments and service history online",
      "They can pay invoices and accept quotes there too",
      "Automatic appointment reminder emails",
      "Annual service reminders based on each appliance's due date",
      "Review requests after a job is completed or an invoice is paid",
    ],
  },
  {
    title: "Digital Forms & Certificates",
    icon: FileText,
    description: "Pre-built forms for recording work across different trades.",
    items: [
      "Gas service records",
      "Breakdown reports",
      "Commissioning records (gas, oil, and heat pump)",
      "Oil tank inspections and risk assessments",
      "Combustion analysis records",
      "Fire valve and oil line vacuum tests",
      "Heat pump service and commissioning forms",
    ],
  },
  {
    title: "Photos & Files",
    icon: ClipboardCheck,
    description: "Document your work visually and keep supporting files with the job.",
    items: [
      "Attach photos to jobs",
      "File uploads for supporting documents",
      "PDF export for customer certificates",
    ],
  },
  {
    title: "Reports & Analytics",
    icon: BarChart3,
    description: "Understand your business with real data, not guesswork.",
    items: [
      "Jobs completed by technician",
      "Revenue tracking and trends",
      "Outstanding invoice balances",
      "Upcoming and overdue services",
      "Export invoices to CSV",
      "Monthly report on your website, by email and PDF",
    ],
  },
  {
    title: "Team Management",
    icon: Building2,
    description: "Manage team access and job assignments.",
    items: [
      "Roles for admins, office staff, technicians, bookkeepers and accountants",
      "Invite people by email or with a link",
      "Per-engineer job assignment and tracking",
      "Leave and holidays, checked when you book jobs",
      "Shared shopping lists",
      "A daily email with tomorrow's jobs",
      "Company settings and branding",
      "Lookup options for custom dropdown values",
    ],
  },
  {
    title: "Website Builder",
    icon: Globe,
    description: "Build a business website alongside your job management tools.",
    items: [
      "Pre-built pages based on your chosen template",
      "Block-based editor — hero, FAQ, testimonials, case studies, gallery, contact form, and more",
      "Connect a custom domain and provision SSL after DNS verification",
      "Structured business data, with FAQ and breadcrumb data where applicable",
      "Automatic XML sitemap and robots.txt",
      "Image upload library with automatic WebP optimisation",
      "Per-page SEO settings for meta title and description",
      "Draft and published pages",
      "Built-in blog",
      "Free listing in our Find a Tradesperson directory",
    ],
  },
  {
    title: "Social Media",
    icon: Share2,
    description: "Show off your work without logging in to four different apps.",
    items: [
      "Connect Facebook, Instagram, X and Google Business",
      "Write a post once and schedule it for later",
      "Use photos from your jobs",
      "Get post ideas from AI, using credits, and approve them before they go out",
    ],
  },
];

const assistantAbilities = [
  {
    icon: Search,
    title: "It looks things up",
    items: [
      "Jobs, schedules and site addresses",
      "Appliances and when they were last serviced",
      "Customers and new enquiries",
      "Your price list and free online booking slots",
      "Invoices and quotes, if your role allows it",
    ],
  },
  {
    icon: ClipboardList,
    title: "It prepares work for approval",
    items: [
      "Draft invoices for completed jobs",
      "Draft quotes, with any price that isn't on your list flagged",
      "New bookings and job moves, checked against jobs and leave",
      "Customer emails you can edit before they go",
    ],
  },
  {
    icon: Lock,
    title: "It has firm limits",
    items: [
      "It can't approve its own requests",
      "It can't take payments or delete records",
      "Customer phone numbers and emails, job notes and photos stay hidden",
      "It sees no more than your own login does",
    ],
  },
];

const tradeSupport = [
  { icon: Flame, title: "Gas Boilers", desc: "Gas service and commissioning records" },
  { icon: Droplets, title: "Oil Boilers", desc: "Oil inspection and service records" },
  { icon: ThermometerSun, title: "Heat Pumps", desc: "Commissioning and service records" },
  { icon: Wrench, title: "Plumbers", desc: "Manage plumbing jobs, customers and invoices" },
];

export default function FeaturesPage() {
  return (
    <MarketingLayout>
      <SEOHead
        title="Features — Heating and Plumbing Business Tools"
        description="Explore TradeWorkDesk's job management, quotes, invoices, expenses, digital forms, customer portal, website builder and AI assistant access for heating engineers and plumbers."
        canonical={`${SITE_URL}/features`}
        schema={[
          breadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: "Features", url: `${SITE_URL}/features` },
          ]),
          softwareApplicationSchema(),
        ]}
      />

      <section className="bg-gradient-to-br from-slate-50 to-white py-12 md:py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row items-start gap-10 lg:gap-14">
            <div className="flex-1 min-w-0">
              <h1 className="font-display text-4xl md:text-5xl font-bold text-slate-900">
                Tools for heating engineers and plumbers, in one platform
              </h1>
              <p className="mt-6 text-lg text-slate-600 leading-relaxed">
                Run your jobs, invoices, expenses and website from one place, whether you work with gas, oil, plumbing or heat pumps.
              </p>
            </div>
            <img className="lg:w-1/2 rounded-xl border" src="/desk/customers.webp" width="1110" height="600" alt="Customer contacts in a demonstration account"/>
          </div>
        </div>
      </section>

      <section className="bg-white border-y border-slate-200 py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {tradeSupport.map((t) => (
              <div key={t.title} className="flex items-start gap-4 p-4">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                  <t.icon className="w-6 h-6 text-primary" />
                </div>
                <div>
                  <h2 className="font-display font-semibold text-slate-900">{t.title}</h2>
                  <p className="text-sm text-slate-500 mt-1">{t.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20">
          {featureGroups.map((group, i) => (
            <div
              key={group.title}
              className={`flex flex-col lg:flex-row gap-12 items-start ${
                i % 2 === 1 ? "lg:flex-row-reverse" : ""
              }`}
            >
              <div className="flex-1">
                <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mb-5">
                  <group.icon className="w-7 h-7 text-primary" />
                </div>
                <h2 id={group.title==="Website Builder"?"website":undefined} className="font-display text-2xl md:text-3xl font-bold text-slate-900">
                  {group.title}
                </h2>
                <p className="mt-3 text-slate-600 text-lg">{group.description}</p>
              </div>
              <div className="flex-1 bg-slate-50 rounded-2xl p-8">
                <ul className="space-y-3">
                  {group.items.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm text-slate-700">
                      <CheckCircle className="w-5 h-5 text-green-500 shrink-0 mt-0.5" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section id="ai-assistant" className="scroll-mt-20 bg-slate-900 py-20 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
            <div>
              <h2 className="font-display text-3xl md:text-4xl font-bold">
                Ask your AI assistant. You approve the work.
              </h2>
              <p className="mt-4 text-lg text-slate-300 leading-relaxed">
                Connect Claude or ChatGPT to TradeWorkDesk, then ask what's booked this week or have it draft a quote between visits. Nothing is created, booked or sent until someone on your team approves it.
              </p>
              <p className="mt-4 text-slate-300 leading-relaxed">
                This is in early access, so we switch it on for each company on request. You'll need your own assistant account; ChatGPT custom connectors require a Business or Enterprise/Edu workspace.
              </p>
              <Button asChild size="lg" className="mt-8 bg-white text-primary hover:bg-slate-100 text-base px-8 h-12">
                <Link href="/contact">
                  Ask for early access
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Link>
              </Button>
            </div>
            <figure>
              <div className="space-y-4 rounded-2xl bg-white p-5 text-slate-900 sm:p-6">
                <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-slate-100 px-4 py-3 text-sm">
                  <span className="sr-only">You ask: </span>Draft a quote for Bob's boiler enquiry.
                </p>
                <p className="max-w-[90%] text-sm leading-relaxed">
                  <span className="sr-only">The assistant replies: </span>It's ready and waiting for your approval. The total is £2,280 including VAT. The fitting price isn't on your price list, so check that one.
                </p>
                <div className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-semibold">Draft quote for Bob Jones</p>
                      <p className="mt-0.5 text-sm text-slate-600">In your Approvals list</p>
                    </div>
                    <p className="font-bold tabular-nums">£2,280.00</p>
                  </div>
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Check before approving: 1 price not from your price list.</p>
                  <div className="mt-4 flex justify-end gap-2 text-sm font-semibold" aria-hidden="true">
                    <span className="rounded-lg border border-slate-300 px-3 py-2">Reject</span>
                    <span className="rounded-lg bg-primary px-3 py-2 text-white">Approve and create draft</span>
                  </div>
                </div>
              </div>
              <figcaption className="mt-3 text-sm text-slate-300">An example with a made-up customer.</figcaption>
            </figure>
          </div>

          <div className="mt-14 grid gap-10 border-t border-slate-700 pt-10 md:grid-cols-3">
            {assistantAbilities.map((ability) => (
              <div key={ability.title}>
                <h3 className="flex items-start gap-2 font-display text-lg font-semibold">
                  <ability.icon className="mt-1 h-5 w-5 shrink-0 text-teal-400" aria-hidden="true" />
                  {ability.title}
                </h3>
                <ul className="mt-4 space-y-2.5 text-sm text-slate-300">
                  {ability.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-10 text-sm text-slate-300">
            What your assistant looks up is sent to the company that runs it. See our{" "}
            <Link href="/privacy-policy" className="text-white underline underline-offset-2">privacy policy</Link>.
          </p>
        </div>
      </section>

      <section className="bg-slate-50 border-y border-slate-200 py-16 md:py-20">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-2xl md:text-3xl font-bold text-slate-900">
            Tools for heating and plumbing businesses
          </h2>
          <p className="mt-4 text-slate-600 leading-relaxed">
            Manage jobs, customer records and forms alongside a website for your business.
          </p>
        </div>
      </section>

      <section className="bg-primary py-16 md:py-20">
        <div className="max-w-3xl mx-auto px-4 text-center text-white">
          <h2 className="font-display text-3xl md:text-4xl font-bold">
            See it in action
          </h2>
          <p className="mt-4 text-lg text-blue-100">
            Start your free trial. No credit card required.
          </p>
          <Button asChild
              size="lg"
              className="mt-8 bg-white text-primary hover:bg-blue-50 text-base px-8 h-12"
            ><Link href="/register">
              Start Free Trial
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link></Button>
        </div>
      </section>
    </MarketingLayout>
  );
}
