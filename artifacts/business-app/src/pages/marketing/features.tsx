import { Link } from "wouter";
import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema, softwareApplicationSchema } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import {
  Briefcase, Users, FileText, BarChart3, Shield, Smartphone,
  ClipboardCheck, Camera, Wifi, Wrench, Building2, ArrowRight,
  CheckCircle, Flame, Droplets, ThermometerSun, Globe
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
    title: "Customer & Property Records",
    icon: Users,
    description: "Keep customer, property and appliance records together.",
    items: [
      "Customer profiles with contact details",
      "Multiple properties per customer (ideal for landlords)",
      "Appliance records with make and model",
      "View recent jobs for an appliance",
      "Property notes — access codes, parking, pets",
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
    ],
  },
  {
    title: "Team Management",
    icon: Building2,
    description: "Manage team access and job assignments.",
    items: [
      "Role-based access (admin, office staff, technician)",
      "Invite codes for easy team onboarding",
      "Per-engineer job assignment and tracking",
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
        description="Explore TradeWorkDesk's job management, digital forms, customer records, reports and team tools for heating engineers and plumbers."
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
                Keep customer records, organise your team and manage your website alongside gas, oil, plumbing and heat pump jobs.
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
