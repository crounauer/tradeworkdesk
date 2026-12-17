import { Link } from "wouter";
import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema, faqSchema, softwareApplicationSchema } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import { CheckCircle, ArrowRight, Shield } from "lucide-react";

const UK_BADGE_SRC = "/images/proudly-uk-made-badge.png";

interface TradePageConfig {
  slug: string;
  h1: string;
  title: string;
  description: string;
  intro: string;
  painPoints?: string[];
  workflow?: { title: string; body: string }[];
  migration?: { title: string; body: string }[];
  relatedLinks?: { href: string; label: string }[];
  features: string[];
  credentials: { body: string; label: string }[];
  faqs: { question: string; answer: string }[];
}

const tradePages: Record<string, TradePageConfig> = {
  "gas-engineer-software": {
    slug: "gas-engineer-software",
    h1: "Software Built for Gas Engineers",
    title: "Gas Engineer Software — Job Management for Gas Safe Engineers",
    description:
      "Gas engineer software for UK Gas Safe businesses. Manage boiler services, breakdowns, CP12 records, customers and jobs without generic forms or disconnected spreadsheets.",
    intro:
      "Run the complete gas-engineering workflow in one place: book the job, capture appliance and safety readings, produce the service record, follow up the quote and schedule the next visit. TradeWorkDesk is for Gas Safe registered engineers who need trade-specific records alongside day-to-day job management.",
    painPoints: [
      "Service records scattered across paper, photos and separate apps",
      "Customer, property and appliance history split between spreadsheets",
      "Annual landlord and boiler-service visits missed or followed up manually",
      "Office staff unable to see what each engineer has completed on site",
    ],
    workflow: [
      { title: "1. Book and assign", body: "Create the job against the correct customer, property and appliance, then assign it to an engineer." },
      { title: "2. Record the work", body: "Capture service, breakdown, commissioning, combustion and safety details in structured gas forms." },
      { title: "3. Close the loop", body: "Export the completed record, raise the invoice and retain the full history for future work." },
    ],
    migration: [
      { title: "Import your customer list", body: "Bring existing customer data into one workspace instead of re-keying every contact." },
      { title: "Start with live jobs", body: "Run current jobs in TradeWorkDesk first, then add recurring services and historical records in a controlled rollout." },
      { title: "Keep the audit trail", body: "Attach existing service documents and photos to the relevant customer, property and job." },
    ],
    relatedLinks: [
      { href: "/landlord-gas-safety-software", label: "CP12 and landlord gas safety" },
      { href: "/scheduling-software", label: "Engineer scheduling" },
      { href: "/quoting-software", label: "Quotes to booked jobs" },
    ],
    features: [
      "Gas Safe compliant service records and breakdown reports",
      "Commissioning forms for new boiler installations",
      "Combustion analysis and flue gas recording",
      "Fire valve test and oil line vacuum test forms",
      "Customer and property records organised by appliance",
      "Complete audit trail for Gas Safe inspections",
      "Works on mobile — even in boiler cupboards with poor signal",
      "Job scheduling, assignment, and tracking",
      "Reports for revenue, jobs completed, and overdue services",
    ],
    credentials: [
      { label: "Gas Safe Register", body: "Our forms capture every data point required by Gas Safe Register inspections, including appliance details, flue readings, and safety device checks." },
      { label: "Industry Compliance", body: "All digital service records, breakdown reports, and commissioning forms are designed to meet current UK gas safety regulations." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by a working plumber who couldn't find software built for how gas engineers and heating trades actually operate on site." },
    ],
    faqs: [
      {
        question: "Is TradeWorkDesk approved by Gas Safe?",
        answer:
          "TradeWorkDesk is a record-management platform, not a Gas Safe approval body. It provides structured fields for relevant work and appliance details so engineers can retain organised evidence. Engineers remain responsible for the accuracy and compliance of each record.",
      },
      {
        question: "Can I use TradeWorkDesk for CP12 landlord certificates?",
        answer:
          "Yes. Service records created in TradeWorkDesk can be exported as PDFs suitable for landlord gas safety certificates. All required fields are included.",
      },
      {
        question: "Does it work offline?",
        answer:
          "TradeWorkDesk is a web application that works on phones, tablets and desktops. Its workflow should not be described as fully offline; verify connectivity requirements for the forms and records your team needs before relying on it at a no-signal site.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Job management and a business website are included together. See our pricing page for current monthly prices. Start with a 30-day free trial — no credit card required.",
      },
    ],
  },
  "boiler-service-management-software": {
    slug: "boiler-service-management-software",
    h1: "Boiler Service Management Software",
    title: "Boiler Service Management Software — Manage Your Heating Business",
    description:
      "Boiler service management and reminder software for UK heating businesses. Schedule annual services, retain appliance history, complete gas records and follow up overdue work.",
    intro:
      "This page is for businesses that win repeat work through annual boiler services. TradeWorkDesk keeps each customer, property, appliance, service date and job connected, so the office can identify due work and engineers can complete the correct record on site.",
    painPoints: [
      "Annual service dates held in diaries, inboxes and spreadsheets",
      "Office staff cannot see which visits are overdue or booked",
      "Previous service details unavailable when the engineer reaches the property",
      "Completed services and invoices managed in separate systems",
    ],
    workflow: [
      { title: "1. See what is due", body: "Use customer, property and appliance records to identify upcoming and overdue maintenance." },
      { title: "2. Book the visit", body: "Schedule and assign the service, with the latest appliance history linked to the job." },
      { title: "3. Complete and plan again", body: "Record the work, attach evidence, invoice the customer and retain the history for the next service." },
    ],
    migration: [
      { title: "Start with the live service list", body: "Import customers first and prioritise records with an upcoming service or known appliance details." },
      { title: "Move one recurring route at a time", body: "Replace spreadsheet reminders with TradeWorkDesk for a small service area before expanding." },
    ],
    relatedLinks: [
      { href: "/gas-engineer-software", label: "Gas engineer workflows" },
      { href: "/scheduling-software", label: "Service scheduling" },
      { href: "/job-management-software-heating-engineers", label: "Day-to-day job management" },
    ],
    features: [
      "Full job lifecycle management — from booking to completion",
      "Customer database with property and appliance tracking",
      "Annual service scheduling and reminders",
      "Digital service records, breakdown reports, and commissioning forms",
      "Team management with role-based access",
      "Revenue and job completion reporting",
      "Quick search across all customers, properties, and jobs",
      "Photo documentation",
      "Compliance-ready records for Gas Safe inspections",
      "No contracts — monthly billing, cancel anytime",
    ],
    credentials: [
      { label: "Gas Safe Register", body: "Service records and compliance documentation designed around Gas Safe Register requirements for domestic and commercial gas work." },
      { label: "OFTEC", body: "Oil boiler service and inspection records aligned with OFTEC standards for oil-fired appliance maintenance." },
      { label: "Built by a Tradesperson", body: "Created by a working plumber who understands the compliance demands of running a heating business day to day." },
    ],
    faqs: [
      {
        question: "Can I manage multiple engineers?",
        answer:
          "Yes. Two users are included, and you can add more team members for a monthly charge per user. Assign jobs and manage access with different role levels.",
      },
      {
        question: "Can I import my existing customer data?",
        answer:
          "Yes. You can import customer data via CSV upload. Our support team can also help you migrate data from your existing system.",
      },
      {
        question: "Is my data backed up?",
        answer:
          "Yes. All data is automatically backed up and stored securely in UK/EU data centres. We maintain multiple backups to ensure your records are never lost.",
      },
      {
        question: "Do I need to install anything?",
        answer:
          "No. TradeWorkDesk is web-based and works in any modern browser — Chrome, Safari, Firefox, or Edge. No app to download, no software to install.",
      },
    ],
  },
  "job-management-software-heating-engineers": {
    slug: "job-management-software-heating-engineers",
    h1: "Job Management Software for Heating Engineers",
    title: "Job Management Software for Heating Engineers — Track Every Job",
    description:
      "Job management software for UK gas, oil and heat-pump engineers. Manage enquiries, assignments, schedules, appliance history, forms, quotes and invoices from one workflow.",
    intro:
      "Use TradeWorkDesk to manage the job from first enquiry to final invoice. The system is specifically organised around heating-engineer work: customers, properties, appliances, service records, quotes, schedules and follow-up tasks stay connected.",
    painPoints: [
      "New enquiries and accepted quotes need re-keying into another system",
      "Engineers arrive without the property's full appliance or service history",
      "Office and field teams use different diaries and status updates",
      "Completed forms, photos, quotes and invoices are stored separately",
    ],
    workflow: [
      { title: "1. Capture the enquiry", body: "Turn an incoming request into a quote or scheduled job linked to the right customer and property." },
      { title: "2. Assign and complete", body: "Give the engineer the schedule, job details and appliance history, then capture the required records on site." },
      { title: "3. Invoice and follow up", body: "Move the completed job to invoicing and retain a complete service trail for the next enquiry." },
    ],
    migration: [
      { title: "Replace the double entry", body: "Start with the customer and job records currently copied between forms, spreadsheets and calendar tools." },
      { title: "Add existing history gradually", body: "Prioritise active customers, recurring services and open quotations rather than trying to migrate every old document at once." },
      { title: "Train around one complete job", body: "Use a test enquiry through booking, service record and invoice so the whole team sees the same workflow." },
    ],
    relatedLinks: [
      { href: "/quoting-software", label: "Heating engineer quoting" },
      { href: "/scheduling-software", label: "Job scheduling" },
      { href: "/invoicing-software", label: "Jobs to invoices" },
    ],
    features: [
      "Create and assign jobs in seconds",
      "Track job status — scheduled, in progress, completed",
      "Attach service records and photos to jobs",
      "Link jobs to specific customers, properties, and appliances",
      "Schedule recurring annual services",
      "Job completion reports with full audit trail",
      "Filter and search jobs by date, status, or engineer",
      "Mobile-friendly — manage jobs from your phone",
      "Multi-engineer support with team scheduling",
      "Integration with digital forms for gas, oil, and heat pump work",
    ],
    credentials: [
      { label: "Gas Safe Register", body: "Pre-built forms aligned with Gas Safe inspection requirements for domestic and commercial gas installations and servicing." },
      { label: "OFTEC", body: "Oil heating workflows designed around OFTEC compliance standards for oil-fired appliance installation and maintenance." },
      { label: "MCS (Microgeneration Certification Scheme)", body: "Heat pump commissioning and service records structured to support MCS certification requirements." },
    ],
    faqs: [
      {
        question: "How is this different from a generic job management app?",
        answer:
          "Generic apps don't understand heating industry requirements. TradeWorkDesk includes pre-built gas service forms, appliance tracking, Gas Safe compliant records, and workflows designed specifically for how heating engineers work.",
      },
      {
        question: "Can my office staff use it too?",
        answer:
          "Yes. TradeWorkDesk has role-based access — admins and office staff can create and manage jobs, while technicians see their assigned work and complete forms on site.",
      },
      {
        question: "Can I see all my engineers' jobs at once?",
        answer:
          "Yes. The dashboard gives you a real-time overview of all jobs across your team, filterable by status, date, and engineer.",
      },
      {
        question: "Is there a limit on the number of jobs?",
        answer:
          "Jobs are included without a monthly job limit.",
      },
    ],
  },
  "oil-engineer-software": {
    slug: "oil-engineer-software",
    h1: "Software Built for Oil Engineers",
    title: "Oil Engineer Software — Job Management for OFTEC Engineers",
    description:
      "Purpose-built job management software for OFTEC registered oil engineers. Digital inspection records, service forms, tank assessments, and compliance tools.",
    intro:
      "TradeWorkDesk is designed for OFTEC registered oil heating engineers. From tank inspections and service records to commissioning forms and compliance documentation — every workflow reflects how oil engineers actually work in the field.",
    features: [
      "OFTEC-compliant service and inspection records",
      "Oil tank condition assessment forms",
      "Fire valve and oil line vacuum test documentation",
      "Commissioning forms for oil boiler installations",
      "Customer and property records organised by appliance",
      "Complete audit trail for OFTEC inspections",
      "Works on mobile — even in rural locations with poor signal",
      "Job scheduling, assignment, and tracking",
      "Reports for revenue, jobs completed, and overdue services",
    ],
    credentials: [
      { label: "OFTEC (Oil Firing Technical Association)", body: "All inspection and service records are structured around OFTEC compliance requirements, including CD/11 and CD/12 equivalent documentation." },
      { label: "Industry Standards", body: "Tank condition assessments, fire valve tests, and oil line vacuum tests follow current UK industry standards for oil-fired heating installations." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by an OFTEC-trained plumber, so oil heating workflows reflect real-world inspection and servicing requirements." },
    ],
    faqs: [
      {
        question: "Does TradeWorkDesk support OFTEC documentation?",
        answer:
          "Yes. TradeWorkDesk includes forms and record structures designed to meet OFTEC inspection requirements, including CD/11 and CD/12 equivalent records, tank condition assessments, and commissioning documentation.",
      },
      {
        question: "Can I record oil tank inspection details?",
        answer:
          "Yes. You can document tank type, condition, bund status, oil line routing, fire valve position, and all other details required for a thorough oil tank assessment.",
      },
      {
        question: "Is it suitable for rural areas with poor mobile signal?",
        answer:
          "TradeWorkDesk is web-based and works on any device with a browser. Forms can be completed on site and submitted once connectivity is restored, making it ideal for rural oil heating work.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Job management and a business website are included together. See our pricing page for current monthly prices. Start with a 30-day free trial — no credit card required.",
      },
    ],
  },
  "heat-pump-engineer-software": {
    slug: "heat-pump-engineer-software",
    h1: "Software Built for Heat Pump Engineers",
    title: "Heat Pump Engineer Software — Job Management for MCS Engineers",
    description:
      "Purpose-built job management software for MCS certified heat pump engineers. Digital commissioning forms, service records, performance logging, and compliance tools.",
    intro:
      "TradeWorkDesk supports MCS certified heat pump installers and service engineers. From air source and ground source commissioning to ongoing maintenance records — every workflow is built around heat pump industry requirements.",
    features: [
      "MCS-compliant commissioning and handover documentation",
      "Heat pump service and maintenance records",
      "Performance data logging (COP, flow temps, refrigerant pressures)",
      "Air source and ground source heat pump support",
      "Customer and property records with system specifications",
      "Complete audit trail for MCS and manufacturer inspections",
      "Works on mobile — complete forms on site",
      "Job scheduling, assignment, and tracking",
      "Reports for revenue, jobs completed, and overdue services",
    ],
    credentials: [
      { label: "MCS (Microgeneration Certification Scheme)", body: "Commissioning forms, handover documentation, and service records are structured to meet MCS certification requirements for renewable heating installations." },
      { label: "Manufacturer Standards", body: "Performance data logging supports COP readings, flow temperatures, and refrigerant pressures aligned with manufacturer commissioning requirements." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by a working plumber, with heat pump workflows shaped by ongoing feedback from installers using the platform." },
    ],
    faqs: [
      {
        question: "Does TradeWorkDesk support MCS documentation?",
        answer:
          "Yes. TradeWorkDesk includes commissioning forms, handover packs, and service records designed to meet MCS certification requirements. All mandatory data points for MCS inspections are captured.",
      },
      {
        question: "Can I log heat pump performance data?",
        answer:
          "Yes. You can record COP readings, flow and return temperatures, refrigerant pressures, and other performance metrics as part of service records, building a performance history for each installation.",
      },
      {
        question: "Does it handle both air source and ground source heat pumps?",
        answer:
          "Yes. TradeWorkDesk supports both ASHP and GSHP installations, with appropriate form fields for each system type including borehole details, collector loop specifications, and defrost cycle records.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Job management and a business website are included together. See our pricing page for current monthly prices. Start with a 30-day free trial — no credit card required.",
      },
    ],
  },
  "plumber-software": {
    slug: "plumber-software",
    h1: "Software Built for Plumbers",
    title: "Plumber Software — Job Management for Plumbing Businesses",
    description:
      "Purpose-built job management software for plumbers. Track bathroom installs, leak repairs, unvented cylinders, and all plumbing work with digital forms and customer records.",
    intro:
      "TradeWorkDesk isn't just for heating engineers — it's built for general plumbers too. Whether you're fitting bathrooms, repairing leaks, installing unvented cylinders, or maintaining commercial plumbing systems, every feature works for your trade.",
    features: [
      "Job management for all plumbing work types",
      "Digital job sheets and completion reports",
      "Customer and property records with full job history",
      "Photo documentation for before/after evidence",
      "Unvented hot water cylinder records (G3 qualified work)",
      "Quote and invoice tracking",
      "Works on mobile — complete forms on site",
      "Job scheduling, assignment, and tracking",
      "Reports for revenue, jobs completed, and outstanding work",
    ],
    credentials: [
      { label: "CIPHE (Chartered Institute of Plumbing and Heating Engineering)", body: "TradeWorkDesk helps maintain professional documentation standards aligned with CIPHE expectations for qualified plumbers." },
      { label: "G3 Unvented Hot Water", body: "Dedicated record structures for G3-qualified unvented hot water cylinder work, including installation records, safety device checks, and annual service documentation." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by a working plumber who understands the documentation and compliance needs of general plumbing businesses." },
    ],
    faqs: [
      {
        question: "Is TradeWorkDesk suitable for general plumbing, not just heating?",
        answer:
          "Absolutely. While TradeWorkDesk has deep features for heating work, it's equally effective for general plumbing — bathroom installs, leak repairs, waste systems, rainwater harvesting, and commercial plumbing maintenance.",
      },
      {
        question: "Can I track unvented cylinder work?",
        answer:
          "Yes. TradeWorkDesk supports documentation for G3-qualified unvented hot water work, including installation records, safety device checks, and annual service documentation.",
      },
      {
        question: "Does it support CIPHE membership records?",
        answer:
          "TradeWorkDesk helps you maintain professional records that demonstrate competence to bodies like CIPHE (Chartered Institute of Plumbing and Heating Engineering), with complete job histories and documentation trails.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Job management and a business website are included together. See our pricing page for current monthly prices. Start with a 30-day free trial — no credit card required.",
      },
    ],
  },
  "landlord-gas-safety-software": {
    slug: "landlord-gas-safety-software",
    h1: "Landlord Gas Safety Certificate Software",
    title: "Landlord Gas Safety Software — CP12 Certificates & Annual Checks",
    description:
      "Software for managing landlord gas safety certificates (CP12s), annual safety checks, and multi-property portfolios. Built for gas engineers serving landlords and letting agents.",
    intro:
      "If you carry out landlord gas safety checks, TradeWorkDesk streamlines the entire process. Manage CP12 certificates, schedule annual checks across property portfolios, and keep landlords and letting agents informed — all from one platform.",
    features: [
      "CP12 landlord gas safety certificate generation",
      "Annual service scheduling with automatic reminders",
      "Multi-property portfolio management",
      "Landlord and letting agent contact management",
      "Appliance-level records per property",
      "PDF certificate export for landlord records",
      "Overdue check alerts and compliance tracking",
      "Bulk scheduling for property portfolios",
      "Complete audit trail for Gas Safe inspections",
    ],
    credentials: [
      { label: "Gas Safe Register", body: "CP12 landlord gas safety records capture appliance details, flue readings and safety device checks." },
      { label: "Regulatory Compliance", body: "Records meet the requirements of the Gas Safety (Installation and Use) Regulations 1998 for landlord gas safety checks on rented properties." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by a working plumber who understands the documentation and scheduling demands of portfolio work." },
    ],
    faqs: [
      {
        question: "Can I generate CP12 certificates with TradeWorkDesk?",
        answer:
          "Yes. TradeWorkDesk produces digital landlord gas safety records (CP12s) capturing appliance details, flue readings and safety device checks. Records can be exported as PDFs for landlords.",
      },
      {
        question: "How does the annual reminder system work?",
        answer:
          "TradeWorkDesk tracks the anniversary date of every landlord gas safety check. You receive alerts when checks are approaching due, and you can schedule them in bulk across an entire property portfolio.",
      },
      {
        question: "Can landlords or letting agents access their certificates?",
        answer:
          "You can export completed CP12 certificates as PDFs and send them directly to landlords or letting agents. All records are stored permanently for your compliance records.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Job management and a business website are included together. See our pricing page for current monthly prices. Start with a 30-day free trial — no credit card required.",
      },
    ],
  },
  "sole-trader-software": {
    slug: "sole-trader-software",
    h1: "Software for Sole Trader Engineers & Plumbers",
    title: "Sole Trader Software — Affordable Job Management for One-Person Businesses",
    description:
      "Affordable job management software for sole trader gas engineers, oil engineers, heat pump installers, and plumbers. All the tools you need at a price that works for a one-person business.",
    intro:
      "TradeWorkDesk brings job management, customer records, scheduling and a business website together for sole traders.",
    features: [
      "Full job management for a single user",
      "Customer and property database",
      "Annual service reminders and scheduling",
      "Photo documentation",
      "PDF export for customer records and certificates",
      "Revenue and job completion reporting",
      "Works on mobile — your office in your pocket",
      "No contracts — monthly billing, cancel anytime",
      "30-day free trial, no credit card required",
    ],
    credentials: [
      { label: "Gas Safe, OFTEC & MCS Compliance", body: "Gas Safe service records, OFTEC inspection forms, and MCS commissioning documentation are included for trade professionals." },
      { label: "Affordable Professional Tools", body: "Job management, digital forms and a business website are included together. See our pricing page for current monthly prices." },
      { label: "Built for One-Person Businesses", body: "Designed by a founder who started as a sole trader and knows that affordability and simplicity are essential for independent engineers and plumbers." },
    ],
    faqs: [
      {
        question: "Is TradeWorkDesk suitable for a sole trader?",
        answer:
          "Yes. Job management, customer records, scheduling, digital forms and a business website are included, with two users.",
      },
      {
        question: "Can I upgrade later if I take on staff?",
        answer:
          "Yes. You can add extra users for a monthly charge per user without changing products.",
      },
      {
        question: "Do I still get compliance features?",
        answer:
          "Gas, oil and heat pump forms are included with TradeWorkDesk.",
      },
      {
        question: "Is there a discount for annual billing?",
        answer:
          "Billing is monthly. There is no annual payment option.",
      },
    ],
  },
  "heating-company-software": {
    slug: "heating-company-software",
    h1: "Software for Multi-Engineer Heating Companies",
    title: "Heating Company Software — Manage a Multi-Engineer Team",
    description:
      "Heating company software for businesses with multiple engineers, office staff and active jobs. Coordinate workloads, permissions, compliance oversight and company reporting.",
    intro:
      "This solution is for multi-engineer heating and plumbing companies that need team coordination and management oversight—not individual engineers looking for a general job-management app. Use it to assign work, control access and review operational progress across the company.",
    features: [
      "Multi-engineer team management",
      "Job assignment and workload balancing",
      "Role-based access — admin, office staff, and technician roles",
      "Real-time job status tracking across all engineers",
      "Company-wide reporting — revenue, jobs, and performance",
      "Centralised customer and property database",
      "Compliance oversight — track certifications and form completion",
      "Digital forms for gas, oil, heat pump, and plumbing work",
      "Unlimited jobs included",
      "No per-job fees — flat monthly pricing",
    ],
    credentials: [
      { label: "Gas Safe & OFTEC Compliance", body: "Gas and oil forms are included, so your team can produce consistent documentation across every engineer." },
      { label: "MCS Certification Support", body: "Heat pump commissioning and service records meet MCS requirements, supporting companies that operate across multiple fuel types." },
      { label: "Built for Growing Businesses", body: "Designed with input from multi-engineer heating and plumbing companies who need role-based access, team oversight, and consistent compliance across their workforce." },
    ],
    faqs: [
      {
        question: "How many engineers can use TradeWorkDesk?",
        answer:
          "Two users are included. Add more team members for a monthly charge per user. Every user gets their own login with appropriate access levels.",
      },
      {
        question: "Can office staff manage jobs without going on site?",
        answer:
          "Yes. Admin and office roles can create jobs, assign them to engineers, manage customer records, and run reports from the office. Technician roles see their assigned work and complete forms on site.",
      },
      {
        question: "Can I see what all my engineers are doing in real time?",
        answer:
          "Yes. The dashboard shows all active jobs across your team with status updates. You can filter by engineer, date, job type, or status to see exactly where work stands.",
      },
      {
        question: "How much does it cost for a team?",
        answer:
          "The subscription includes two users, job management and a business website. Additional users are charged monthly. See the pricing page for current prices.",
      },
    ],
  },
  "invoicing-software": {
    slug: "invoicing-software",
    h1: "Invoicing Software for Trades",
    title: "Invoicing Software for Trades — Invoice & Get Paid Faster",
    description:
      "Invoicing and payment tracking for heating engineers, gas engineers and plumbers. Raise invoices from completed jobs, track what's owed, and take card payments.",
    intro:
      "Stop chasing paperwork at the end of the day. TradeWorkDesk turns a completed job into a professional invoice in a couple of taps, tracks what every customer owes you, and lets you take card payments online — so you get paid faster without leaving the tools.",
    features: [
      "Create invoices directly from jobs and quotes",
      "Itemised line items for labour, parts and materials",
      "Track invoice status — draft, sent, paid and overdue",
      "Take online card payments with Stripe",
      "Email invoices to customers as branded PDFs",
      "See outstanding balances across all customers at a glance",
      "Your company logo, details and VAT number on every invoice",
      "Works on mobile — invoice from the van or the customer's doorstep",
    ],
    credentials: [
      { label: "Secure Payments", body: "Card payments are handled by Stripe, so sensitive card details never touch TradeWorkDesk and payouts go straight to your bank." },
      { label: "Accurate Records", body: "Invoices link back to the job, customer and property, giving you a clear financial trail alongside your service history." },
      { label: "Built by a Tradesperson", body: "TradeWorkDesk was created by a working plumber, so invoicing is designed around how trades actually bill — jobs first, paperwork second." },
    ],
    faqs: [
      {
        question: "Can I turn a completed job into an invoice?",
        answer:
          "Yes. Once a job is done you can raise an invoice from it in a couple of taps, with the customer and line items already filled in. You can also create invoices from scratch or from an accepted quote.",
      },
      {
        question: "Can customers pay online?",
        answer:
          "Yes. Connect Stripe and your invoices can include a secure card payment link, so customers can pay online and the payment is tracked automatically against the invoice.",
      },
      {
        question: "Can I see who still owes me money?",
        answer:
          "Yes. Invoice status shows what's draft, sent, paid and overdue, and you can see outstanding balances across your customers so nothing slips through the cracks.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Invoicing is included with job management and your business website. Start with a 30-day free trial.",
      },
    ],
  },
  "scheduling-software": {
    slug: "scheduling-software",
    h1: "Engineer Scheduling Software for Heating Teams",
    title: "Engineer Scheduling Software — Plan, Assign & Track Heating Jobs",
    description:
      "Engineer scheduling software for UK heating businesses. Assign jobs, plan recurring boiler services, see team availability and keep field engineers connected to the office.",
    intro:
      "Keep job scheduling and job management in the same system. TradeWorkDesk lets the office assign work to the right engineer, see the active schedule and keep service, customer and appliance details attached to every appointment.",
    painPoints: [
      "Office calendars and engineer diaries drift out of sync",
      "Recurring boiler services are booked manually",
      "Jobs are assigned without the full property and appliance context",
      "Changes are passed by phone instead of updating the job record",
    ],
    workflow: [
      { title: "1. Plan the work", body: "Create the job, capture timing requirements and select the engineer or team member responsible." },
      { title: "2. Keep the office in sync", body: "Review scheduled work and current status without maintaining a separate spreadsheet or diary." },
      { title: "3. Complete and reschedule", body: "Complete the job, retain the service record and plan the next recurring visit where applicable." },
    ],
    migration: [
      { title: "Import active diary data first", body: "Move future appointments and recurring service dates before historical jobs." },
      { title: "Keep one source of truth", body: "Stop updating a second spreadsheet once jobs are actively scheduled in TradeWorkDesk." },
      { title: "Roll out by engineer", body: "Move one engineer's live schedule at a time and review the workflow with office staff." },
    ],
    relatedLinks: [
      { href: "/boiler-service-management-software", label: "Boiler service reminders" },
      { href: "/heating-company-software", label: "Multi-engineer management" },
      { href: "/job-management-software-heating-engineers", label: "Complete job workflow" },
    ],
    features: [
      "Schedule jobs and appointments across your team",
      "Assign work to specific engineers and balance workloads",
      "Two-way Google Calendar sync",
      "Schedule recurring maintenance and annual service visits",
      "See the day or week at a glance with job status",
      "Automatic reminders so annual services aren't missed",
      "Reassign jobs quickly when plans change",
      "Works on mobile — check and update your schedule on site",
    ],
    credentials: [
      { label: "Google Calendar Sync", body: "Jobs scheduled in TradeWorkDesk appear in your Google Calendar and stay in sync, so there's one diary for the whole business." },
      { label: "Recurring Services", body: "Set up annual gas safety checks and maintenance visits once, and let reminders keep customers on schedule — great for recurring revenue." },
      { label: "Built for the Field", body: "Designed for engineers who are rarely at a desk, so the schedule works just as well from the van as from the office." },
    ],
    faqs: [
      {
        question: "Does it sync with Google Calendar?",
        answer:
          "Yes. TradeWorkDesk offers two-way Google Calendar sync, so jobs you schedule appear in your calendar and stay up to date across your devices.",
      },
      {
        question: "Can I schedule recurring maintenance visits?",
        answer:
          "Yes. You can schedule recurring maintenance and annual service visits, with reminders so regular customers are booked back in and nothing is missed.",
      },
      {
        question: "Can I assign jobs to different engineers?",
        answer:
          "Yes. On team plans you can assign jobs to specific engineers, balance workloads across the week, and reassign quickly when plans change.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Scheduling is included with job management and your business website. Start with a 30-day free trial.",
      },
    ],
  },
  "quoting-software": {
    slug: "quoting-software",
    h1: "Quoting Software for Heating Engineers and Trades",
    title: "Job Quoting Software — From Enquiry to Quote, Job & Invoice",
    description:
      "Job quote software for heating engineers and trade businesses. Capture enquiries, build itemised quotes, follow up customers and turn accepted quotes into jobs and invoices.",
    intro:
      "This is quoting software for the full trade workflow, not a stand-alone document builder. TradeWorkDesk keeps each enquiry, quote, customer, job and invoice connected so an accepted quote does not disappear into email or require the office to re-key it.",
    painPoints: [
      "Enquiries remain in a shared inbox until someone follows up",
      "Quotes are copied into separate job and invoice documents",
      "No clear list of quoted, accepted, won or lost work",
      "Site visits start without the accepted scope and customer details",
    ],
    workflow: [
      { title: "1. Capture the enquiry", body: "Bring website and manually entered enquiries into one follow-up list." },
      { title: "2. Build and send the quote", body: "Add labour, materials and customer-specific details, then track the quote's current status." },
      { title: "3. Convert accepted work", body: "Turn the accepted quote into a scheduled job and retain the agreed scope for invoicing." },
    ],
    migration: [
      { title: "Start with open quotes", body: "Import or recreate current opportunities so the office immediately has one follow-up list." },
      { title: "Standardise quote items", body: "Create reusable labour and material items for the work your team quotes most often." },
      { title: "Connect the next step", body: "Require accepted quotes to become jobs rather than starting again in a calendar or spreadsheet." },
    ],
    relatedLinks: [
      { href: "/job-management-software-heating-engineers", label: "Heating engineer job management" },
      { href: "/invoicing-software", label: "Quote-to-invoice workflow" },
      { href: "/scheduling-software", label: "Schedule accepted jobs" },
    ],
    features: [
      "Capture enquiries and quote requests from your website",
      "Create itemised quotes for labour, parts and materials",
      "Email branded quotes to customers",
      "Track enquiry status — new, contacted, quoted and won",
      "Quote follow-up email templates to chase pending work",
      "Convert accepted quotes into jobs and invoices in a tap",
      "Keep every quote linked to the customer and property",
      "Quote from anywhere — mobile friendly",
    ],
    credentials: [
      { label: "Capture Every Lead", body: "Contact and quote forms on your TradeWorkDesk website feed straight into your enquiries, so no request is lost in an inbox." },
      { label: "Faster Follow-up", body: "Built-in quote follow-up templates make it easy to chase outstanding quotes and win work that would otherwise go cold." },
      { label: "No Double Entry", body: "An accepted quote becomes a job and then an invoice without re-typing details, keeping your pipeline and your records in sync." },
    ],
    faqs: [
      {
        question: "Can I send quotes to customers?",
        answer:
          "Yes. You can create itemised quotes and email them to customers as branded documents, then track whether each quote is still pending, won or lost.",
      },
      {
        question: "Where do quote requests come from?",
        answer:
          "Contact and quote forms on your TradeWorkDesk website capture enquiries directly, so quote requests land in your enquiries list ready to action.",
      },
      {
        question: "What happens when a customer accepts a quote?",
        answer:
          "You can convert an accepted quote into a job to schedule the work, and into an invoice to get paid — without re-entering the customer's details.",
      },
      {
        question: "How much does it cost?",
        answer:
          "Quoting is included with job management and your business website. Start with a 30-day free trial.",
      },
    ],
  },
  "best-job-management-software-for-trades": {
    slug: "best-job-management-software-for-trades",
    h1: "The Best Job Management Software for Trades",
    title: "Best Job Management Software for Trades — What to Look For",
    description:
      "What to look for in job management software for heating engineers, gas engineers and plumbers — and how TradeWorkDesk delivers trade-specific forms, mobile and fair pricing.",
    intro:
      "There are plenty of field service tools, but most are generic platforms adapted for trades. If you're a heating engineer, gas engineer or plumber, the best job management software is the one built around your jobs, your compliance forms and the way you actually work on site. Here's what matters — and how TradeWorkDesk measures up.",
    features: [
      "Trade-specific compliance forms — not generic job sheets",
      "Gas Safe, OFTEC and MCS ready documentation",
      "Works on mobile, even with poor signal in boiler cupboards",
      "Customer, property and appliance history in one place",
      "Scheduling with Google Calendar sync and recurring services",
      "Quoting and invoicing with online card payments",
      "Clear, flat pricing with no per-job fees",
      "UK-built and supported, with a 30-day free trial",
    ],
    credentials: [
      { label: "Built for Trades, Not Adapted", body: "TradeWorkDesk is designed around gas, oil, heat pump and plumbing work, so the forms and workflows match your trade instead of a generic template." },
      { label: "Fair, Predictable Pricing", body: "Job management and a business website are included in one monthly subscription, with no per-job fees." },
      { label: "Made in the UK", body: "Built and supported in the UK by a team that understands UK compliance, from Gas Safe records to landlord certificates." },
    ],
    faqs: [
      {
        question: "What should trades look for in job management software?",
        answer:
          "Look for trade-specific compliance forms, strong mobile support for on-site work, customer and appliance history, scheduling, quoting and invoicing, and transparent pricing without per-job fees.",
      },
      {
        question: "Why is generic field service software not ideal for trades?",
        answer:
          "Generic tools often lack the compliance forms gas, oil and heat pump engineers need, so you end up adapting your workflow to the software. TradeWorkDesk is built around trade documentation instead.",
      },
      {
        question: "Is TradeWorkDesk suitable for sole traders and teams?",
        answer:
          "Yes. Two users are included, and teams can add users for a monthly charge per user.",
      },
      {
        question: "Can I try it before committing?",
        answer:
          "Yes. Start a 30-day free trial — no credit card required and no contract — so you can test it on real jobs before deciding.",
      },
    ],
  },
};

export default function TradeLandingPage({ slug }: { slug: string }) {
  const config = tradePages[slug];
  if (!config) return null;

  return (
    <MarketingLayout>
      <SEOHead
        title={config.title}
        description={config.description}
        canonical={`${SITE_URL}/${config.slug}`}
        schema={[
          breadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: config.h1, url: `${SITE_URL}/${config.slug}` },
          ]),
          faqSchema(config.faqs),
          softwareApplicationSchema(),
        ]}
      />

      <section className="bg-gradient-to-br from-slate-50 to-white py-20 md:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <div className="mb-5 flex items-center gap-3">
              <img
                src={UK_BADGE_SRC}
                alt="Proudly UK Made"
                className="h-14 w-14 sm:h-16 sm:w-16 object-contain"
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                  const fallback = e.currentTarget.nextElementSibling as HTMLSpanElement | null;
                  if (fallback) fallback.style.display = "inline-flex";
                }}
              />
              <span className="hidden items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">
                Proudly UK Made
              </span>
            </div>
            <h1 className="font-display text-4xl md:text-5xl font-bold text-slate-900">
              {config.h1}
            </h1>
            <p className="mt-6 text-lg text-slate-600 leading-relaxed">{config.intro}</p>
            <div className="mt-8 flex flex-wrap gap-4">
              <Link href="/register">
                <Button size="lg" className="text-base px-8 h-12">
                  Start 30-Day Free Trial
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </Link>
              <Link href="/features">
                <Button size="lg" variant="outline" className="text-base px-8 h-12">
                  See All Features
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-white py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-slate-900 mb-10">
            What you get
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
            {config.features.map((f) => (
              <div key={f} className="flex items-start gap-3 p-4 rounded-xl hover:bg-slate-50 transition-colors">
                <CheckCircle className="w-5 h-5 text-green-500 shrink-0 mt-0.5" />
                <span className="text-slate-700">{f}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {config.painPoints && config.workflow && (
        <section className="bg-slate-950 py-20 text-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-[0.85fr_1.15fr] gap-12 items-start">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wide text-blue-300">A complete product workflow</p>
              <h2 className="font-display text-3xl md:text-4xl font-bold mt-3">
                Replace disconnected admin with one clear process
              </h2>
              <ul className="mt-8 space-y-4">
                {config.painPoints.map((point) => (
                  <li key={point} className="flex gap-3 text-slate-300">
                    <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div
              className="rounded-2xl border border-slate-700 bg-slate-900 p-4 sm:p-6 shadow-2xl"
              role="img"
              aria-label={`Example TradeWorkDesk workflow for ${config.h1}`}
            >
              <div className="flex items-center gap-2 border-b border-slate-700 pb-4 mb-5">
                <span className="w-3 h-3 rounded-full bg-red-400" />
                <span className="w-3 h-3 rounded-full bg-amber-400" />
                <span className="w-3 h-3 rounded-full bg-emerald-400" />
                <span className="ml-3 text-sm text-slate-400">TradeWorkDesk workflow preview</span>
              </div>
              <div className="space-y-3">
                {config.workflow.map((step, index) => (
                  <div key={step.title} className="grid grid-cols-[36px_1fr] gap-3 rounded-xl border border-slate-700 bg-slate-800/80 p-4">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/15 text-sm font-bold text-blue-300">
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="font-display font-semibold text-white">{step.title.replace(/^\d+\.\s*/, "")}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-300">{step.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="bg-white py-20 border-t border-slate-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-4 flex items-center gap-2">
            <img
              src={UK_BADGE_SRC}
              alt="Proudly UK Made"
              className="h-10 w-10 object-contain opacity-90"
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Proudly UK Made</span>
          </div>
          <h2 className="font-display text-3xl font-bold text-slate-900 mb-4">
            Credentials &amp; industry standards
          </h2>
          <p className="text-lg text-slate-600 mb-10 max-w-2xl">
            TradeWorkDesk is built around the compliance and documentation standards that matter to your trade.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {config.credentials.map((cred) => (
              <div key={cred.label} className="flex items-start gap-4 p-6 rounded-2xl border border-slate-200 bg-slate-50">
                <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-slate-900">{cred.label}</h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">{cred.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {config.migration && (
        <section className="bg-white py-20">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <p className="text-sm font-semibold uppercase tracking-wide text-primary">Switch without a big-bang migration</p>
            <h2 className="font-display text-3xl font-bold text-slate-900 mt-3">
              A practical way to move from spreadsheets or another system
            </h2>
            <div className="grid md:grid-cols-3 gap-5 mt-10">
              {config.migration.map((item, index) => (
                <div key={item.title} className="rounded-xl border border-slate-200 p-6">
                  <span className="text-sm font-bold text-primary">0{index + 1}</span>
                  <h3 className="font-display font-semibold text-lg text-slate-900 mt-3">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {config.relatedLinks && (
        <section className="bg-white pb-16">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="font-display text-xl font-bold text-slate-900 mb-4">Related TradeWorkDesk workflows</h2>
            <div className="flex flex-wrap gap-3">
              {config.relatedLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:border-primary hover:text-primary"
                >
                  {item.label}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="bg-slate-50 py-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-slate-900 text-center mb-12">
            Frequently Asked Questions
          </h2>
          <div className="space-y-6">
            {config.faqs.map((faq) => (
              <div key={faq.question} className="bg-white rounded-xl p-6 border border-slate-200">
                <h3 className="font-display font-semibold text-slate-900">{faq.question}</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{faq.answer}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-primary py-16">
        <div className="max-w-3xl mx-auto px-4 text-center text-white">
          <h2 className="font-display text-3xl font-bold">
            Ready to get started?
          </h2>
          <p className="mt-4 text-lg text-blue-100">
            30-day free trial. No credit card required. Set up in under 5 minutes.
          </p>
          <Link href="/register">
            <Button size="lg" className="mt-8 bg-white text-primary hover:bg-blue-50 text-base px-8 h-12">
              Start 30-Day Free Trial
              <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </Link>
        </div>
      </section>
    </MarketingLayout>
  );
}
