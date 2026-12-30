import "@/components/connected-desk.css"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Rocket, Building2, Users, Briefcase, Receipt, Globe2, CalendarDays, Megaphone, Wrench, Camera, WifiOff, FileText, Bot, Bell } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";

type Step = {
  title: string;
  detail: string;
  href: string;
  label: string;
};

type Phase = {
  id: string;
  title: string;
  icon: React.ElementType;
  eta: string;
  steps: Step[];
};

const phases: Phase[] = [
  {
    id: "day-1-core",
    title: "Day 1: Core Setup",
    icon: Building2,
    eta: "30-45 min",
    steps: [
      {
        title: "Complete company profile",
        detail: "Set logo, contact details, business identity, address, registrations, and invoicing defaults.",
        href: "/admin/company-settings?tab=profile",
        label: "Open Company Settings",
      },
      {
        title: "Set team access and assignment",
        detail: "Invite your team, choose a role for each person and set who can be given jobs. Bookkeeper and Accountant roles are available too.",
        href: "/admin/company-settings?tab=team&teamTab=team",
        label: "Open Team Settings",
      },
      {
        title: "Add your services and prices",
        detail: "List the work you do, with prices and how long each job takes. Jobs, quotes, invoices and online booking all use this list.",
        href: "/admin/company-settings?tab=catalogue",
        label: "Open Catalogue",
      },
      {
        title: "Check your invoice details",
        detail: "Set your invoice numbers, VAT, payment terms and bank details before you send anything.",
        href: "/admin/company-settings?tab=finance&financeTab=invoicing",
        label: "Open Invoicing Settings",
      },
    ],
  },
  {
    id: "day-1-operations",
    title: "Day 1: Start Operating",
    icon: Briefcase,
    eta: "20-30 min",
    steps: [
      {
        title: "Add your customers",
        detail: "Import your existing customers from a CSV file, or add one by hand. Then add a property and its appliances so you can track services.",
        href: "/customers",
        label: "Open Customers",
      },
      {
        title: "Book your first job",
        detail: "Create a job from Dashboard or Jobs and assign the correct engineer.",
        href: "/jobs",
        label: "Open Jobs",
      },
      {
        title: "Run schedule and follow-up workflow",
        detail: "Use Schedule for planning and Follow-Ups for awaiting parts / return visits.",
        href: "/schedule",
        label: "Open Schedule",
      },
    ],
  },
  {
    id: "day-2-cashflow",
    title: "Day 2: Cashflow & Payments",
    icon: Receipt,
    eta: "20 min",
    steps: [
      {
        title: "Set up payment providers",
        detail: "Connect Stripe and/or GoCardless so payment links can be embedded in invoices.",
        href: "/admin/company-settings?tab=finance&financeTab=payments",
        label: "Open Payments",
      },
      {
        title: "Send a quote",
        detail: "Email a quote with a link the customer can use to accept it. Then turn it into a job without retyping anything.",
        href: "/invoices?type=quote",
        label: "Open Quotes",
      },
      {
        title: "Create and send invoice",
        detail: "Issue your first invoice and test customer payment journey end-to-end.",
        href: "/invoices",
        label: "Open Invoices",
      },
      {
        title: "Start tracking expenses",
        detail: "Import a bank statement, attach receipts and see the VAT you can reclaim. Export it all for your accountant.",
        href: "/expenses",
        label: "Open Expenses",
      },
      {
        title: "Review reports",
        detail: "See what you're owed, your revenue and which services are overdue.",
        href: "/reporting?tab=reports",
        label: "Open Reports",
      },
    ],
  },
  {
    id: "week-1-customers",
    title: "Week 1: Keep Customers Informed",
    icon: Bell,
    eta: "20 min",
    steps: [
      {
        title: "Turn on reminder emails",
        detail: "Remind customers about booked appointments and when their annual service is due. You can also email engineers their jobs for tomorrow.",
        href: "/admin/company-settings?tab=notifications",
        label: "Open Notifications",
      },
      {
        title: "Check your email wording",
        detail: "Read through the emails customers receive and change them to sound like you.",
        href: "/admin/email-templates",
        label: "Open Email Templates",
      },
      {
        title: "Invite a customer to the portal",
        detail: "Open a customer and expand Customer Portal. They can see their service history, pay invoices and accept quotes online.",
        href: "/customers",
        label: "Open Customers",
      },
      {
        title: "Ask for reviews",
        detail: "Add your review links, then send requests yourself or automatically after each job.",
        href: "/review-requests",
        label: "Open Review Requests",
      },
    ],
  },
  {
    id: "week-1-website",
    title: "Week 1: Website, Leads & Growth",
    icon: Globe2,
    eta: "45-60 min",
    steps: [
      {
        title: "Launch website",
        detail: "Configure pages, branding, forms, domain, and publish your website.",
        href: "/website",
        label: "Open Website Setup",
      },
      {
        title: "Take bookings online",
        detail: "Set your hours and services, then add the Online Booking block to a page on your website.",
        href: "/booking/setup",
        label: "Open Booking Setup",
      },
      {
        title: "Join Find a Tradesperson",
        detail: "List your business in our free public directory, with your services and the area you cover.",
        href: "/admin/company-settings?tab=directory",
        label: "Open Directory",
      },
      {
        title: "Connect social media",
        detail: "Sign in to Facebook, Instagram, X or Google Business, then write and schedule posts from one place.",
        href: "/admin/social",
        label: "Open Social Media",
      },
      {
        title: "Monitor analytics",
        detail: "See visits, enquiries and your most popular pages, plus a report each month on how your site is doing.",
        href: "/reporting?tab=analytics",
        label: "Open Analytics",
      },
    ],
  },
  {
    id: "ongoing-optimisation",
    title: "Ongoing Optimisation",
    icon: Megaphone,
    eta: "Weekly",
    steps: [
      {
        title: "Keep on top of follow-ups",
        detail: "Check who is waiting for parts or a return visit, and book them in when you're ready.",
        href: "/follow-ups",
        label: "Open Follow-Ups",
      },
      {
        title: "Record time off",
        detail: "Add holidays and sick leave so nobody is booked when they're away.",
        href: "/leave-holidays",
        label: "Open Leave & Holidays",
      },
      {
        title: "Share shopping lists",
        detail: "List the parts you need, assign the list to an engineer and tick items off as they're bought.",
        href: "/shopping-lists",
        label: "Open Shopping Lists",
      },
      {
        title: "Use engineering calculators",
        detail: "Use built-in tools for sizing, siting and compliance checks.",
        href: "/tools",
        label: "Open Tools",
      },
    ],
  },
  {
    id: "ai-assistant",
    title: "Optional: Connect an AI Assistant",
    icon: Bot,
    eta: "10 min",
    steps: [
      {
        title: "Ask us to switch it on",
        detail: "AI assistant access is in early access and is off until we turn it on for your company. Send us a support ticket to ask for it.",
        href: "/support",
        label: "Open Support",
      },
      {
        title: "Connect Claude or ChatGPT",
        detail: "You need your own assistant account. The User Guide covers both connection methods, and they work with two-factor authentication.",
        href: "/help#ai-assistant",
        label: "See how to connect",
      },
      {
        title: "Try a question, then a request",
        detail: "Ask “What jobs are booked this week?”, then ask it to draft a quote for one of your enquiries. It can look things up straight away, but every change waits for approval.",
        href: "/help#ai-assistant",
        label: "See what you can ask",
      },
      {
        title: "Approve or reject the request",
        detail: "Quotes, invoices, bookings, job moves and customer emails all wait in Approvals. Read each one before you approve it. Nothing happens until you do.",
        href: "/approvals",
        label: "Open Approvals",
      },
    ],
  },
];

const technicianPhases: Phase[] = [
  {
    id: "first-day",
    title: "Your First Day",
    icon: Briefcase,
    eta: "10 min",
    steps: [
      {
        title: "Find your jobs",
        detail: "Your assigned jobs for today and upcoming visits show on the Dashboard and Schedule.",
        href: "/schedule",
        label: "Open Schedule",
      },
      {
        title: "Open a job",
        detail: "Tap into a job to see the customer, property, appliance history, and any notes left by the office.",
        href: "/jobs",
        label: "Open Jobs",
      },
      {
        title: "Log your time",
        detail: "Choose Start Time Attended when you arrive and Stop Time Attended when you leave, so the office can bill the right hours.",
        href: "/jobs",
        label: "Open Jobs",
      },
    ],
  },
  {
    id: "on-site-workflow",
    title: "On-Site Workflow",
    icon: Camera,
    eta: "As you work",
    steps: [
      {
        title: "Upload photos and documents",
        detail: "Take photos of the appliance, faults, or nameplates, and upload any paperwork straight from the job.",
        href: "/jobs",
        label: "Open Jobs",
      },
      {
        title: "Complete service forms",
        detail: "Fill in service records, breakdown reports, or commissioning forms from the job's Actions & Forms section.",
        href: "/jobs",
        label: "Open Jobs",
      },
      {
        title: "Add parts and services used",
        detail: "Record parts fitted and services carried out so the office can invoice accurately.",
        href: "/jobs",
        label: "Open Jobs",
      },
    ],
  },
  {
    id: "staying-on-track",
    title: "Staying On Track",
    icon: WifiOff,
    eta: "Ongoing",
    steps: [
      {
        title: "Work offline if needed",
        detail: "No signal at a property? Keep working — changes sync automatically once you're back online.",
        href: "/jobs",
        label: "Open Jobs",
      },
      {
        title: "Flag jobs needing another visit",
        detail: "If parts are needed or the job isn't finished, mark it as requiring a follow-up.",
        href: "/follow-ups",
        label: "Open Follow-Ups",
      },
      {
        title: "Check your shopping list",
        detail: "If enabled for you, track parts you need to order or pick up.",
        href: "/shopping-lists",
        label: "Open Shopping Lists",
      },
    ],
  },
];

export default function GettingStartedPage() {
  const { profile } = useAuth();
  const isTechnician = profile?.role === "technician";

  if (isTechnician) {
    return (
      <div className="desk desk-setup space-y-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-3xl font-display font-bold text-foreground flex items-center gap-2">
              <Rocket className="w-7 h-7 text-primary" />
              Getting Started
            </h1>
            <p className="text-muted-foreground mt-1">
              A quick guide to finding your jobs and getting work logged correctly.
            </p>
          </div>
          <Badge variant="secondary" className="h-fit">New Technician</Badge>
        </div>

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="p-5">
            <p className="text-sm text-muted-foreground">
              Tip: work through these in order on your first job. Each step links directly to the relevant screen.
            </p>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {technicianPhases.map((phase) => {
            const Icon = phase.icon;
            return (
              <Card key={phase.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Icon className="w-4 h-4 text-primary" />
                    {phase.title}
                    <Badge variant="outline" className="ml-auto">{phase.eta}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {phase.steps.map((step) => (
                    <div key={step.title} className="rounded-lg border p-3">
                      <p className="font-semibold text-sm flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        {step.title}
                      </p>
                      <p className="text-sm text-muted-foreground mt-1">{step.detail}</p>
                      <Link href={step.href} className="inline-flex mt-2 text-sm text-primary hover:underline">
                        {step.label}
                      </Link>
                    </div>
                  ))}
                </CardContent>
              </Card>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><Camera className="w-4 h-4" /> Photos & Docs</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">Upload photos and files directly from a job to keep records complete.</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><FileText className="w-4 h-4" /> Forms</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">Service records, breakdown reports and commissioning forms live under each job.</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><WifiOff className="w-4 h-4" /> Offline Mode</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">No signal on-site? Keep working — everything syncs when you're back online.</CardContent>
          </Card>
        </div>

        <Card className="p-5 text-center border-slate-200 bg-slate-50">
          <p className="text-sm text-muted-foreground">
            Need more detail? Visit the <Link href="/help" className="text-primary hover:underline font-medium">User Guide</Link> for step-by-step walkthroughs.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="desk desk-setup space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-3xl font-display font-bold text-foreground flex items-center gap-2">
            <Rocket className="w-7 h-7 text-primary" />
            Getting Started
          </h1>
          <p className="text-muted-foreground mt-1">
            Set up your business, book your first job and send your first invoice.
          </p>
        </div>
        <Badge variant="secondary" className="h-fit">Recommended first 7 days</Badge>
      </div>

      <Card className="border-primary/20 bg-primary/5">
        <CardContent className="p-5">
          <p className="text-sm text-muted-foreground">
            Tip: complete the phases in order. Each step links directly to the relevant screen so you can work through setup without hunting through menus.
          </p>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {phases.map((phase) => {
          const Icon = phase.icon;
          return (
            <Card key={phase.id}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Icon className="w-4 h-4 text-primary" />
                  {phase.title}
                  <Badge variant="outline" className="ml-auto">{phase.eta}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {phase.steps.map((step) => (
                  <div key={step.title} className="rounded-lg border p-3">
                    <p className="font-semibold text-sm flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      {step.title}
                    </p>
                    <p className="text-sm text-muted-foreground mt-1">{step.detail}</p>
                    <Link href={step.href} className="inline-flex mt-2 text-sm text-primary hover:underline">
                      {step.label}
                    </Link>
                  </div>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Users className="w-4 h-4" /> Team</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Set user roles, assignability, and invite workflow before workload increases.</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><CalendarDays className="w-4 h-4" /> Delivery</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Use Schedule, Follow-Ups and Maintenance Plans to prevent missed visits.</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Wrench className="w-4 h-4" /> Compliance</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Keep job forms and files together for your records.</CardContent>
        </Card>
      </div>

      <Card className="p-5 text-center border-slate-200 bg-slate-50">
        <p className="text-sm text-muted-foreground">
          Need help choosing the next setup step? Visit the <Link href="/help" className="text-primary hover:underline font-medium">User Guide</Link> for detailed walkthroughs by module.
        </p>
      </Card>
    </div>
  );
}
