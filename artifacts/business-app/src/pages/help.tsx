import { useEffect, useRef, useState } from "react";
import { useLocationProperty } from "wouter/use-browser-location";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ChevronDown, ChevronRight, BookOpen, Rocket, Users,
  Briefcase, CalendarDays, Receipt, CreditCard, ShieldCheck,
  UserCog, HelpCircle, CheckCircle2, Wrench, Settings2, Share2, Globe2, Megaphone,
  ExternalLink, Bot, Wallet, Bell, BarChart3, CheckSquare,
} from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

type HelpItem = { q: string; a: string | React.ReactNode };
type HelpSection = {
  id: string;
  title: string;
  icon: React.ElementType;
  color: string;
  roles?: string[];
  items: HelpItem[];
};

type PartnerProduct = {
  id: string;
  name: string;
  category: string;
  partner_name?: string | null;
  description_short: string;
  cta_label: string;
  partner_url: string;
  logo_url?: string | null;
  disclosure_text?: string | null;
};

const ASSISTANT_URL = "https://www.tradeworkdesk.co.uk/api/mcp";
/** Identifies Claude to our sign-in. It is public, not a secret. */
const CLAUDE_CLIENT_ID = "ef136106-9eda-4c7d-ba64-1ef933f68b0e";

const sections: HelpSection[] = [
  {
    id: "getting-started",
    title: "Getting Started",
    icon: Rocket,
    color: "text-blue-600 bg-blue-50",
    roles: ["admin", "office_staff", "super_admin"],
    items: [
      {
        q: "What should I do first?",
        a: (
          <ol className="list-decimal list-inside space-y-1.5 text-muted-foreground">
            <li>Open <strong>Getting Started</strong> (left sidebar, above Dashboard) and work through each phase</li>
            <li>Go to <strong>Admin → Company Settings</strong> and fill in your business details</li>
            <li>Add your first <strong>Customer</strong> (Customers menu)</li>
            <li>Add a <strong>Property</strong> for that customer</li>
            <li>Book your first <strong>Job</strong> using the + Book Job button on the dashboard</li>
            <li>Set up <strong>payments</strong> if you want to take card or direct debit payments</li>
          </ol>
        ),
      },
      {
        q: "Where is the full onboarding checklist?",
        a: "Use Getting Started in the left sidebar. It is a launch plan covering setup, payments, customer reminders, your website and day-to-day work, with direct links to each page.",
      },
      {
        q: "How do I invite my team?",
        a: "Go to Admin → Company Settings → Team and choose Invite Team Member. Pick their role, then email the invite or copy the link. It expires after 7 days. When they sign up, they join your company automatically.",
      },
      {
        q: "What can each role do?",
        a: "Admins can use everything, including billing and settings. Office Staff can manage customers, jobs, invoices and expenses, but not billing or company settings. Technicians only see jobs assigned to them, and can fill in forms and record their time. Bookkeepers and Accountants can see invoices, expenses and reports, but can't change company settings.",
      },
      {
        q: "How do I set up my company logo and details?",
        a: "Go to Admin → Company Settings → Profile. You can upload a logo, set company/contact details, registrations, website links, notification emails, and invoicing defaults.",
      },
    ],
  },
  {
    id: "dashboard",
    title: "Dashboard",
    icon: BookOpen,
    color: "text-slate-600 bg-slate-100",
    items: [
      {
        q: "What does the dashboard show?",
        a: "Today's scheduled jobs, upcoming jobs for the next 7 days, and summary stats (jobs today, completed this week, overdue services, unpaid invoices). Technicians only see their own assigned jobs.",
      },
      {
        q: "What are the coloured status badges?",
        a: (
          <div className="space-y-1.5">
            {[
              { label: "Scheduled", cls: "bg-blue-100 text-blue-700" },
              { label: "In Progress", cls: "bg-amber-100 text-amber-700" },
              { label: "Completed", cls: "bg-emerald-100 text-emerald-700" },
              { label: "Awaiting Parts", cls: "bg-orange-100 text-orange-700" },
              { label: "Follow Up Required", cls: "bg-rose-100 text-rose-700" },
              { label: "Invoiced", cls: "bg-purple-100 text-purple-700" },
            ].map((s) => (
              <span key={s.label} className={cn("inline-flex text-xs font-semibold px-2 py-0.5 rounded-full mr-1.5", s.cls)}>
                {s.label}
              </span>
            ))}
          </div>
        ),
      },
      {
        q: "What are Overdue Services?",
        a: "Appliances (boilers etc.) that have passed their next service due date. These come from the appliance records on a property — a reminder to book a service for that customer.",
      },
    ],
  },
  {
    id: "customers",
    title: "Customers & Properties",
    icon: Users,
    color: "text-violet-600 bg-violet-50",
    items: [
      {
        q: "What is the difference between a Customer and a Property?",
        a: "A Customer is the person (with their contact details). A Property is the address where you carry out work. One customer can have multiple properties — e.g. a landlord with several rental houses.",
      },
      {
        q: "How do I add an appliance (boiler) to a property?",
        a: "Open the property, scroll down to the Appliances section, and click Add Appliance. You can set the make, model and serial number, plus burner details. Oil boilers also have a burner stage dropdown (single stage, twin stage or modulating). To set the Next Service Due date, open the appliance and edit it; this date drives overdue service reminders on the dashboard.",
      },
      {
        q: "Can I see a customer's full history?",
        a: "Yes — open a customer record to see all their properties, jobs, invoices, and service records in one place.",
      },
      {
        q: "Can I import my existing customers?",
        a: "Yes. Admins and office staff can open Customers and choose Import CSV. The first row of your file should be column headings. Anyone who matches an existing customer is skipped, so you won't get duplicates.",
      },
      {
        q: "I have the same customer twice. What do I do?",
        a: "Open the record you want to keep and choose Merge Duplicate, then pick the other one. Their jobs, properties and invoices move across, and any blank details are filled in.",
      },
      {
        q: "What is the Customer Portal?",
        a: "A self-service portal where your customers can see their appointments, properties and service history, download invoices, pay online, and accept or decline quotes. Open a customer record and expand Customer Portal to send an invitation. Once access is enabled, use Email Portal Access Guide to email a complete guide covering registration (if needed), sign-in, password resets and using the portal. Expired invitations must be resent first. Sending a guide does not change access or passwords.",
      },
    ],
  },
  {
    id: "jobs",
    title: "Jobs & Schedule",
    icon: Briefcase,
    color: "text-emerald-600 bg-emerald-50",
    items: [
      {
        q: "How do I book a job?",
        a: "Click '+ Book Job' on the dashboard or from the Schedule page. Select a customer, property, job type, date, time, and optionally assign a technician. After booking, you can email the details, or send an SMS if the customer has no email and the SMS add-on has credits. SMS is outbound only and does not record a customer confirmation.",
      },
      {
        q: "What is the difference between an Enquiry and a Job?",
        a: "An Enquiry is an unconfirmed lead — someone who has called or emailed asking about work. You can convert it to a Job once confirmed. Enquiries show as a badge count in the sidebar.",
      },
      {
        q: "Can I send texts from an enquiry?",
        a: "With the SMS Messaging add-on active, admins and office staff can use SMS in the enquiry's Conversation panel. Sending requires available SMS credits; reading history does not spend credits. Texts appear alongside emails and remain visible in the job's SMS Log after conversion. SMS currently supports outbound messages only, not customer text replies.",
      },
      {
        q: "How do I use the Schedule calendar?",
        a: "The Schedule page shows all jobs in Day, Week, or Month view. Admins and office staff can drag and drop jobs to reschedule them. Click on a job to open it.",
      },
      {
        q: "Will I be warned about clashing appointments?",
        a: "All-day jobs, including jobs without a start time, reserve 08:00–17:00 on each day of their date range. When a technician has a job clash, booking and rescheduling forms offer a choice to book anyway or cancel. Leave protection is unchanged and cannot be overridden by this choice. Unassigned jobs do not reserve a technician. Cancelled, completed and invoiced jobs do not block new appointments.",
      },
      {
        q: "Can I schedule separate dates under the same job?",
        a: "Yes. Open a job, expand Scheduled Visits and select Add Visit to book non-consecutive dates, each with its own time, duration and technician (or All day). Each visit appears separately in Schedule and opens the same job. Edit or remove additional visits there; use Edit Job for the primary date. Only the chosen dates reserve the engineer, with clash and leave checks. Notes, documents, billing and completion remain shared by the job. Reopen completed, cancelled or invoiced jobs before adding visits. Visit changes do not send confirmation emails automatically; use Email Customer to share the dates. Rebook creates a separate job and does not copy additional visits.",
      },
      {
        q: "How do I complete a job?",
        a: "Open the job and change the status to Completed. You can also add a service record (e.g. a boiler service certificate), upload photos, and add notes before closing it.",
      },
      {
        q: "What are Follow-Ups?",
        a: "Use + Follow Up on the dashboard or Add Follow-Up on a customer record to track work without booking a job. You can optionally link an existing job and leave the expected parts date blank. In Follow-Ups, mark parts as arrived and book the visit when ready. The original job's technician is selected by default and can be changed; if they are no longer available, choose another technician or leave the job unassigned.",
      },
      {
        q: "What service record forms are available?",
        a: "Boiler Service Record, Breakdown Report, Commissioning Record, Oil Tank Inspection, Oil Tank Risk Assessment, Combustion Analysis, Burner Setup, Fire Valve Test, Oil Line Vacuum Test, Job Completion Report, Heat Pump Service, Heat Pump Commissioning.",
      },
      {
        q: "Where do job files sit?",
        a: "Upload photos and documents to the job's Files tab.",
      },
    ],
  },
  {
    id: "invoices",
    title: "Invoices & Quotes",
    icon: Receipt,
    color: "text-amber-600 bg-amber-50",
    items: [
      {
        q: "How do I create an invoice?",
        a: "Click '+ Invoice' on the dashboard, or open a job and click Create Invoice. Add your line items (labour, parts, VAT), then click Send to email it to the customer.",
      },
      {
        q: "How do I create a quote?",
        a: "Same as an invoice — click '+ Quote'. You can also create one from an enquiry.",
      },
      {
        q: "How does a customer accept a quote?",
        a: "The quote email includes a link to accept it, with no login needed. Customers with portal access can also accept or decline it there. You're told when they do. If they accept by phone, open the quote and choose Mark as Accepted.",
      },
      {
        q: "What happens after a quote is accepted?",
        a: "Open the quote and choose Create Job from Quote to book the work, or Convert to Invoice if no visit is needed. Either way, the details carry over.",
      },
      {
        q: "How do I chase an unpaid invoice?",
        a: "Open the invoice and choose Send Reminder. It emails the customer the balance due. Reminders are only sent when you choose to send one.",
      },
      {
        q: "Can I record a part payment?",
        a: "Yes. Open the invoice and choose Record Payment. Enter the amount, date and method. The invoice shows what's still owed, and you can correct or delete a payment later.",
      },
      {
        q: "Can I reuse a quote or invoice?",
        a: "Yes. Open it and choose Duplicate for Customer to make a copy for someone else.",
      },
      {
        q: "How does online payment work?",
        a: "Once you have connected Stripe (card payments) or GoCardless (direct debit) in Admin → Company Settings → Finance → Payments, customers can pay from the customer portal. With Stripe, invoice and reminder emails also include a secure Pay by Card button that works without a portal login. When the customer pays, the invoice is automatically marked as paid.",
      },
      {
        q: "Where are plans, add-ons and credits managed now?",
        a: "Go to Admin → Company Settings → Finance. Plans, Add Ons and Billing have their own tabs, and Add Ons shows your remaining credits. New add-on sales are paused at the moment, but you can keep using the credits you have.",
      },
      {
        q: "Where can I see all unpaid invoices?",
        a: "The Unpaid Invoices stat on the Dashboard links to a filtered list. You can also go to Invoices and filter by status.",
      },
      {
        q: "Can I add VAT to invoices?",
        a: "Yes — when adding line items you can set the VAT rate per item (0%, 5%, or 20%). The invoice will show the subtotal, VAT total, and grand total.",
      },
      {
        q: "How do I add a discount to an invoice?",
        a: "Open a draft invoice and click Edit. In the totals section, choose Percentage (%) or Fixed amount under Discount and enter the value, then click Save. Discounts apply to the whole invoice before VAT and appear on the invoice PDF, including the copy in the customer portal. Choose No discount to remove one. Percentage discounts cannot exceed 100%, and fixed discounts cannot exceed the subtotal. Sent invoices must be returned to draft before editing.",
      },
      {
        q: "Can I link an existing invoice to a job?",
        a: "Yes. Open an invoice that is not already linked and click Link to job. Search by job reference or description, select the existing job and confirm. Only active, non-cancelled jobs for the same customer are shown; if the invoice has a service address selected, the job must match it. Draft, sent, overdue and paid invoices can be linked. Linking leaves invoice amounts, payments and job status unchanged, and the invoice appears with the job's linked invoices. It does not send an email or move an invoice that is already linked.",
      },
      {
        q: "Can I send an invoice by SMS?",
        a: "With the SMS add-on, choose Send Invoice by SMS on an invoice, or select a linked invoice in a job's Send SMS dialog. The customer receives a secure link valid for 30 days, without needing a portal login. Anyone with the link can view the invoice. A draft is marked sent after the message is accepted.",
      },
    ],
  },
  {
    id: "expenses",
    title: "Expenses",
    icon: Wallet,
    color: "text-lime-700 bg-lime-50",
    roles: ["admin", "office_staff", "bookkeeper", "accountant", "super_admin"],
    items: [
      {
        q: "What can I do in Expenses?",
        a: "Record what your business spends, attach receipts, sort spending into categories and see the VAT you can reclaim. Admins, office staff, bookkeepers and accountants can use it.",
      },
      {
        q: "How do I import a bank statement?",
        a: "Open Expenses and choose Import Bank Statement. You can upload a CSV or PDF of up to 15 MB. For a CSV, check which columns hold the date, description and amount, then confirm. Transactions you've already imported are skipped.",
      },
      {
        q: "How do I categorise lots of expenses at once?",
        a: "Choose Bulk Categorize, enter a word that appears in the description, such as a supplier's name, and pick a category. Tick Remember this to save the rule for future imports.",
      },
      {
        q: "How do I keep a receipt?",
        a: "Find the expense and attach a photo or PDF of the receipt. You can open it again from the same row.",
      },
      {
        q: "What do I give my accountant?",
        a: "Pick the financial year, then choose Export CSV. The year starts on 6 April unless you change it in the financial year settings. You can also invite your accountant with the Accountant role, so they can see invoices, expenses and reports for themselves.",
      },
    ],
  },
  {
    id: "payments",
    title: "Payment Setup",
    icon: CreditCard,
    color: "text-rose-600 bg-rose-50",
    roles: ["admin", "super_admin"],
    items: [
      {
        q: "How do I accept card payments from customers?",
        a: "Go to Admin → Company Settings → Finance → Payments and choose Manage Stripe Connection. This walks you through creating a Stripe account (or linking an existing one). Once connected, a Pay by Card button appears on all invoice emails you send. Customers don't need an account to use it, and they are charged only the balance still due.",
      },
      {
        q: "How do I set up Direct Debit (GoCardless)?",
        a: "Go to Admin → Company Settings → Finance → Payments and connect GoCardless. You will be taken through GoCardless's verification process. Once live, you can collect direct debit or instant bank pay from customers.",
      },
      {
        q: "Is there a transaction fee?",
        a: "Yes — Stripe and GoCardless both charge a small per-transaction fee set by them, not by TradeWorkDesk. Check stripe.com/gb/pricing and gocardless.com/pricing for current rates.",
      },
      {
        q: "Do I need both Stripe and GoCardless?",
        a: "No — you can use one or both. Stripe is best for one-off card payments. GoCardless is better for recurring customers or larger amounts where bank transfer is preferred.",
      },
    ],
  },
  {
    id: "team",
    title: "Team Management",
    icon: ShieldCheck,
    color: "text-sky-600 bg-sky-50",
    roles: ["admin", "super_admin"],
    items: [
      {
        q: "How do I add a new engineer or office staff member?",
        a: "Go to Admin → Company Settings → Team and choose Invite Team Member. Pick a role, then enter their email to send the invite, or leave it blank to copy a link. The invite expires after 7 days.",
      },
      {
        q: "Can I reassign jobs from one technician to another?",
        a: (
          <>
            For one job, admins and office staff can open it, choose Edit Job, pick someone under Assign Technician, then Save Changes. You need to be online, and you'll be warned about clashes and leave. To move several at once, for example when someone is off sick, admins can use{" "}
            <Link href="/admin/reassign-jobs" className="text-primary hover:underline">Reassign Jobs</Link>{" "}
            to pick the technician and a date range.
          </>
        ),
      },
      {
        q: "How do I remove a team member?",
        a: "Reassign any upcoming jobs first. Then go to Admin → Company Settings → Team, find them and choose Remove. This deletes their login and can't be undone. The jobs stay on your account.",
      },
      {
        q: "How do I choose who can be given jobs?",
        a: "Go to Admin → Company Settings → Team and use the Assignable switch next to each person.",
      },
    ],
  },
  {
    id: "website-growth",
    title: "Website, Leads & Analytics",
    icon: Globe2,
    color: "text-cyan-700 bg-cyan-50",
    roles: ["admin", "office_staff", "super_admin"],
    items: [
      {
        q: "How do I launch my website?",
        a: "Open My Website in the top menu. Choose a style, edit your pages, check your contact form, then publish. You get a free web address straight away, and can connect your own domain when you're ready.",
      },
      {
        q: "How do I see how my website is doing?",
        a: "Open Reporting → Analytics. It shows enquiries from your forms, visits, your most popular pages and where visitors came from. There's also a health score with suggestions for what to improve.",
      },
      {
        q: "Where do website leads appear in operations?",
        a: "Forms on your website create an enquiry automatically, marked with where it came from. Suspected spam is held back, and you can restore anything that was caught by mistake.",
      },
      {
        q: "How do I manage website blog and AI writing?",
        a: "Open My Website → Blog to write and publish posts. The AI writing helper uses AI credits. You can see your balance in Company Settings → Finance → Add Ons.",
      },
      {
        q: "How do I get listed on Find a Tradesperson?",
        a: "Go to Admin → Company Settings → Directory and turn on Show my business in the public directory. It's free. Add your services, the area you cover and any manufacturer training, then choose Save Listing.",
      },
    ],
  },
  {
    id: "growth-automation",
    title: "Growth & Automation",
    icon: Megaphone,
    color: "text-fuchsia-700 bg-fuchsia-50",
    roles: ["admin", "office_staff", "super_admin"],
    items: [
      {
        q: "How do I ask customers for reviews?",
        a: "Open My Website → Review Requests and add your Google, Trustpilot or Checkatrade link. You can send a request yourself, or have one sent automatically after a job is completed or an invoice is paid.",
      },
      {
        q: "Can I reply to missed calls automatically?",
        a: "Missed Call Text-Back, in My Website, can text people who ring when you can't answer. It only works with a business number from a supported phone provider, so ask Support before you set it up.",
      },
      {
        q: "What happens to online bookings?",
        a: "They appear in Online Bookings for you to confirm and turn into jobs. See Online Booking below for how to set it up.",
      },
      {
        q: "What about maintenance plans?",
        a: "Open My Website → Maintenance Plans to set up plan levels, with prices and what's included, and record which customers are on each one. You book the visits yourself.",
      },
    ],
  },
  {
    id: "online-booking",
    title: "Online Booking",
    icon: CalendarDays,
    color: "text-indigo-700 bg-indigo-50",
    roles: ["admin", "office_staff", "super_admin"],
    items: [
      {
        q: "How do I set up online booking end to end?",
        a: (
          <div className="space-y-3 text-muted-foreground">
            <p>Use this flow when you want customers to book appointments from your public website page.</p>
            <ol className="list-decimal list-inside space-y-1.5">
              <li>Open <strong>Booking → Booking Setup</strong> and switch on <strong>Enable online booking</strong>.</li>
              <li>Set your <strong>working hours</strong>, slot duration, buffer time, minimum notice and maximum advance window.</li>
              <li>Add your <strong>services</strong> with clear names, descriptions, durations and prices. These are the options customers pick from.</li>
              <li>Choose whether bookings are <strong>auto-confirmed</strong> or sent to the office for review first.</li>
              <li>Decide whether a confirmed booking should <strong>create a job automatically</strong> in TradeWorkDesk.</li>
              <li>Open <strong>Website → Pages</strong>, edit the page with the <strong>Online Booking</strong> block, and add a heading and subheading that match your brand.
              </li>
              <li>Use the block settings to decide whether to show prices, require a postcode, require a job description, and mark complex work as pending approval.</li>
              <li>Save the page, publish it, and test the booking journey from the live website.</li>
            </ol>
          </div>
        ),
      },
      {
        q: "What should a customer see when the booking block is working?",
        a: "Customers should see a list of services first, then the job details form, available dates and times, contact details, and a final confirmation step. If auto-confirm is on they get an immediate confirmation; otherwise the booking stays pending for office review.",
      },
      {
        q: "How do I make sure bookings turn into jobs properly?",
        a: "In Booking Setup, keep Auto-create job in TradeWorkDesk enabled if you want confirmed bookings to enter the job pipeline automatically. If you prefer manual control, switch it off and create jobs yourself after review.",
      },
      {
        q: "Why might a booking not appear on the website?",
        a: "Check that online booking is enabled, the page contains the Online Booking block, the page is published, and at least one active service plus working hours are configured. The block also needs the tenant/site to be connected correctly so it can load services and available slots.",
      },
      {
        q: "How should I handle complex or emergency jobs?",
        a: "Use the complex keywords field to flag urgent or complex requests such as breakdown or no hot water. Those bookings are marked as needing approval so the office can call the customer before confirming a time.",
      },
    ],
  },
  {
    id: "reminders",
    title: "Reminders & Notifications",
    icon: Bell,
    color: "text-orange-700 bg-orange-50",
    roles: ["admin", "super_admin"],
    items: [
      {
        q: "How do I remind customers about appointments?",
        a: "Go to Admin → Company Settings → Notifications and turn on Scheduled job reminder emails. Choose how many days before to send them and at what time. For example, 7, 1 sends one a week before and another the day before.",
      },
      {
        q: "How do I remind customers their annual service is due?",
        a: "In the same Notifications tab, turn on Annual service reminders and choose when the first and follow-up reminders go out. They use the Next Service Due date on each appliance, so keep those up to date. Customers need an email address on file.",
      },
      {
        q: "Can engineers get a list of tomorrow's jobs?",
        a: "Yes. Turn on the technician daily summary in the Notifications tab. Everyone with jobs tomorrow gets one email at the time you choose. Admins can get a summary of the whole company's jobs instead.",
      },
      {
        q: "How do I get alerts on my phone or computer?",
        a: "In the Notifications tab, choose Enable on this device and allow notifications when your browser asks. Admins can choose which alerts each person gets, such as changes to their jobs, new enquiries and payments.",
      },
      {
        q: "How do I change the wording of customer emails?",
        a: "Go to Admin → Email Templates. Text message templates are linked from the bottom of the same page.",
      },
    ],
  },
  {
    id: "reporting",
    title: "Reporting",
    icon: BarChart3,
    color: "text-blue-700 bg-blue-50",
    roles: ["admin", "office_staff", "bookkeeper", "accountant", "super_admin"],
    items: [
      {
        q: "What reports are there?",
        a: "Open Reporting. The Reports tab shows what you're owed, revenue for the last 6 months, jobs by type and status, jobs completed by technician, payments by method, and overdue and upcoming services.",
      },
      {
        q: "What are the other tabs?",
        a: "Analytics covers your website. Customer Portal shows which customers have signed up. Audit Trail shows who changed what. Email Log lists the emails sent to customers. What you can open depends on your role.",
      },
      {
        q: "What is the monthly website report?",
        a: "If your website is published, a report on the previous month appears in Reporting → Analytics. You can download it as a PDF, and it's also emailed to your company's contact address. It covers visits and the technical health of your site.",
      },
    ],
  },
  {
    id: "team-tools",
    title: "Everyday Tools",
    icon: CheckSquare,
    color: "text-indigo-700 bg-indigo-50",
    items: [
      {
        q: "Where do I find these tools?",
        a: "They're in the menu along the top of the page. On a phone, tap More.",
      },
      {
        q: "How do shopping lists work?",
        a: "Create a list, add items from your product catalogue or type your own, and tick them off as you buy them. Admins and office staff can assign a list to one technician or all of them, and email it. An admin can let a technician create their own lists in Company Settings → Team.",
      },
      {
        q: "What is the To-Do List for?",
        a: "It's your own list of tasks that aren't jobs, such as ringing a supplier. For work that belongs to a customer, use Follow-Ups.",
      },
      {
        q: "How do I record holidays and sick leave?",
        a: "Admins and office staff can open Leave & Holidays to add time off for a technician, for whole days or set hours, including leave that repeats. Choose whether jobs can still be booked during it. You can also add public holidays, and admins can put a closure notice on your website.",
      },
      {
        q: "What calculators are included?",
        a: "Tools has calculators and checklists for radiator sizing, hot water running costs, expansion vessels, pump head and pipe sizing, condensate pipes, ventilation, oil tank location, and gas and oil flue siting. Always check the result against current regulations and the manufacturer's instructions.",
      },
      {
        q: "What is Community?",
        a: "A discussion board for tips and questions.",
      },
    ],
  },
  {
    id: "ai-assistant",
    title: "AI Assistant",
    icon: Bot,
    color: "text-teal-700 bg-teal-50",
    items: [
      {
        q: "What does the AI assistant do?",
        a: "It lets you ask an AI assistant, such as Claude or ChatGPT, about your TradeWorkDesk work in plain English. It can look up jobs, customers, enquiries, prices, invoices and quotes. Office staff can also ask it to prepare quotes, invoices, bookings, job moves and customer emails. Those always wait for someone to approve them.",
      },
      {
        q: "How do I get it?",
        a: (
          <>
            It's in early access, so we switch it on for one company at a time. Ask us through{" "}
            <Link href="/support" className="text-primary hover:underline">Support</Link>. You also need your own assistant account. Claude's free plan allows one connection like this. ChatGPT custom MCP connections require a Business or Enterprise/Edu workspace.
          </>
        ),
      },
      {
        q: "How do I connect ChatGPT?",
        a: (
          <ol className="list-decimal list-outside space-y-1.5 pl-4 text-muted-foreground">
            <li>Your ChatGPT workspace admin must have permission to add custom MCP servers</li>
            <li>In ChatGPT, open <strong>Plugins</strong>, choose the <strong>+</strong>, then <strong>Add custom MCP server</strong></li>
            <li>Enter <strong>TradeWorkDesk</strong> as the name and this endpoint: <code className="break-all text-foreground">{ASSISTANT_URL}</code></li>
            <li>Choose OAuth when asked to configure authentication. ChatGPT discovers the sign-in and registration settings itself; don't enter a client ID or secret</li>
            <li>Acknowledge the risk warning, create the connection and complete the TradeWorkDesk sign-in</li>
            <li>Check that the consent page shows your email address, then choose <strong>Allow access</strong></li>
            <li>Start a chat, select TradeWorkDesk, and try “What jobs are booked this week?”</li>
          </ol>
        ),
      },
      {
        q: "How do I connect Claude?",
        a: (
          <ol className="list-decimal list-outside space-y-1.5 pl-4 text-muted-foreground">
            <li>Sign in to TradeWorkDesk with the account you want Claude to use</li>
            <li>In Claude, open <strong>Plugins</strong>, choose <strong>Add</strong>, then <strong>Add custom connector</strong></li>
            <li>Enter this address and continue: <code className="break-all text-foreground">{ASSISTANT_URL}</code></li>
            <li>For the sign-in method choose <strong>OAuth</strong>, then <strong>Your own OAuth client</strong></li>
            <li>Enter this Client ID and leave the secret blank: <code className="break-all text-foreground">{CLAUDE_CLIENT_ID}</code></li>
            <li>Choose <strong>Add</strong>, then <strong>Connect</strong>. Check the TradeWorkDesk page shows your email address, then choose <strong>Allow access</strong></li>
            <li>Start a new chat, open the <strong>+</strong> menu and turn on TradeWorkDesk</li>
          </ol>
        ),
      },
      {
        q: "What can I ask?",
        a: (
          <div className="space-y-2">
            <p>To look something up:</p>
            <ul className="list-disc list-outside space-y-1 pl-4">
              <li>"What jobs are booked this week?"</li>
              <li>"What boiler is at JOB-0012, and when was it last serviced?"</li>
              <li>"Which invoices are overdue?"</li>
              <li>"Show me new enquiries."</li>
            </ul>
            <p>To have something prepared:</p>
            <ul className="list-disc list-outside space-y-1 pl-4">
              <li>"Draft a quote for Bob's boiler enquiry."</li>
              <li>"Create an invoice for JOB-0012."</li>
              <li>"Add Sarah Jones as a customer."</li>
              <li>"Create an enquiry from this email lead."</li>
              <li>"Book Mrs Smith's boiler service for Tuesday at 10."</li>
              <li>"Move JOB-0015 to Thursday afternoon."</li>
              <li>"Email Mrs Smith that her part has arrived."</li>
            </ul>
          </div>
        ),
      },
      {
        q: "How do approvals work?",
        a: (
          <div className="space-y-2">
            <p>When Claude prepares something, <strong>Approvals</strong> appears in the menu with a number. Open it to see exactly what will happen, then approve or reject it.</p>
            <ul className="list-disc list-outside space-y-1 pl-4">
              <li><strong>Invoices and quotes</strong> are created as drafts. Nothing is sent to the customer.</li>
              <li><strong>Customers and enquiries</strong> are added to TradeWorkDesk. New enquiries do not send an acknowledgement email automatically.</li>
              <li><strong>Bookings and moves</strong> go into the schedule, and the engineer is told about a new booking. The customer isn't messaged, but any automatic reminders you use still go out.</li>
              <li><strong>Emails</strong> are sent straight away and can't be undone. You can change the wording first.</li>
            </ul>
            <p>If the job, price or customer changes before you approve, the request is cancelled and nothing is done. Ask Claude to prepare it again. Requests expire after 7 days.</p>
          </div>
        ),
      },
      {
        q: "Who can approve requests?",
        a: "Admins and office staff can approve everything. Bookkeepers and accountants can approve invoices made from completed jobs. Technicians can't ask for or approve anything, but can look up their own jobs. Claude can never approve its own requests.",
      },
      {
        q: "The assistant says it can't make an invoice for a job. Why?",
        a: "The job must be marked completed, must not already have an invoice, and must have something to charge. Claude only uses the time, parts and services recorded on the job, so add any missing charges there and ask again.",
      },
      {
        q: "What can the assistant see?",
        a: "Only what your own login can see. It isn't shown customer phone numbers or email addresses, job notes, photos, files or property access details. It can read job descriptions, enquiries and invoice lines, so avoid putting key codes or passwords in those. What it looks up is sent to the company running the assistant: Anthropic for Claude or OpenAI for ChatGPT.",
      },
      {
        q: "Does it work with two-factor authentication?",
        a: "Yes. You'll be asked for your code when you connect. If you turn on two-factor after connecting, Claude stops working until you connect it again with your code.",
      },
      {
        q: "How do I disconnect an assistant?",
        a: (
          <>
            Open <Link href="/account" className="text-primary hover:underline">My Account</Link>, find Connected assistants and choose Disconnect. It stops working straight away. Signing out of TradeWorkDesk doesn't disconnect it.
          </>
        ),
      },
      {
        q: "The assistant won't connect, or can't do something it should",
        a: (
          <ul className="list-disc list-outside space-y-1 pl-4">
            <li>If it says access isn't enabled, ask us to switch it on for your company</li>
            <li>If a new ability is missing, disconnect and connect again, then start a new chat</li>
            <li>If it writes its own quote or invoice, ask it to "use TradeWorkDesk", and check TradeWorkDesk is turned on in the chat's + menu</li>
            <li>If it keeps asking permission, choose Always allow. The assistant asks once for each ability</li>
            <li>If ChatGPT cannot add the connector, check that you are a Business or Enterprise/Edu admin or have permission to add custom MCP servers</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "account",
    title: "Account & Settings",
    icon: UserCog,
    color: "text-slate-600 bg-slate-100",
    items: [
      {
        q: "Where do I change my password or name?",
        a: "Go to My Account at the bottom of the sidebar. You can update your name, email, and password there.",
      },
      {
        q: "How do I make my account more secure?",
        a: "Turn on two-factor authentication in My Account. You scan a code with an authenticator app, then enter a 6-digit code from it each time you sign in.",
      },
      {
        q: "How do I manage my subscription?",
        a: "Go to Admin → Company Settings → Finance. The Plans and Billing tabs show your subscription.",
      },
      {
        q: "The app seems outdated or not showing new features. What should I do?",
        a: "Tap the Clear Cache button at the bottom of the sidebar. This clears the local cache and reloads the app with the latest version.",
      },
      {
        q: "Can I use the app on my phone?",
        a: "Yes — the app works on any mobile browser. You can also install it as an app by tapping Add to Home Screen in your browser menu for a full-screen experience.",
      },
    ],
  },
  {
    id: "technician",
    title: "Technician Guide",
    icon: Wrench,
    color: "text-teal-600 bg-teal-50",
    roles: ["technician"],
    items: [
      {
        q: "How do I see my jobs for today?",
        a: "Your Dashboard shows today's jobs and upcoming jobs assigned to you. Use the Schedule to see a week or month view.",
      },
      {
        q: "How do I record my time on site?",
        a: "Open the job and choose Start Time Attended when you arrive and Stop Time Attended when you leave. You need a signal to do this.",
      },
      {
        q: "How do I mark a job as complete?",
        a: "Open the job and change the status to Completed. You can add notes, service records and photos before closing it out.",
      },
      {
        q: "What should I do if I am waiting for parts?",
        a: "Set the job status to Awaiting Parts and add a note with what parts are needed and the expected delivery date. The job will appear in the Follow-Ups list so nothing is forgotten.",
      },
      {
        q: "How do I add a service record certificate?",
        a: "Open the job, scroll to the Forms section, and tap the appropriate form (e.g. Boiler Service Record). Fill in the details and save — it is stored against the job.",
      },
      {
        q: "Can I see a customer's appliance history?",
        a: "Yes — open the job and tap the property or customer link. You can see all previous jobs, service records, and appliance details for that address.",
      },
    ],
  },
  {
    id: "social-media",
    title: "Social Media",
    icon: Share2,
    color: "text-pink-600 bg-pink-50",
    roles: ["admin", "super_admin"],
    items: [
      {
        q: "How do I connect my social media accounts?",
        a: (
          <div className="space-y-3">
            <p>Go to <strong>Admin → Social Media → Accounts</strong>. You sign in to each platform, so you don't need any developer keys.</p>
            <ul className="list-disc list-outside space-y-1.5 pl-4">
              <li><strong>Facebook:</strong> choose <strong>Connect Facebook Page</strong> and sign in with the account that manages your Page.</li>
              <li><strong>Instagram:</strong> you need a Business or Creator account linked to a Facebook Page you manage. Choose <strong>Connect Instagram via Facebook</strong>.</li>
              <li><strong>X:</strong> choose <strong>Connect X (Login)</strong> and enter your handle first, so the right account is connected.</li>
              <li><strong>Google Business:</strong> choose <strong>Connect Google Business</strong> and sign in with the Google account that manages your Business Profile.</li>
            </ul>
          </div>
        ),
      },
      {
        q: "How do I create or schedule a post?",
        a: "In Admin → Social Media, write your post, choose the platforms and add a picture if you want one. You can publish it straight away, schedule it for later or keep it as a draft. A preview shows how it will look on each platform.",
      },
      {
        q: "Can I use photos from my jobs?",
        a: "Yes. Choose Select Job Image to use a photo already uploaded to a job. Check that the customer is happy for it to be shared, and that it doesn't show their address or anything private.",
      },
      {
        q: "Can it suggest posts for me?",
        a: "Yes. The Suggestions tab writes ideas you can edit, and you can give it a topic to focus on. Generating posts and images uses AI credits.",
      },
      {
        q: "What does Auto-post do?",
        a: "It publishes suggested posts for you on the accounts where you turn it on. Keep Require approval before posting on if you want to check each one first.",
      },
      {
        q: "My Instagram post failed. Why?",
        a: "Instagram posts need a JPEG picture. Text-only posts aren't supported.",
      },
      {
        q: "An account has stopped posting. What should I do?",
        a: "The connection has probably expired or been removed on the platform. Remove the account in Admin → Social Media → Accounts, then connect it again.",
      },
    ],
  },
];

function AccordionItem({ item }: { item: HelpItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-border/50 last:border-0">
      <button
        type="button"
        className="w-full flex items-start gap-3 py-3.5 text-left"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight className={cn("mt-0.5 shrink-0 w-4 h-4 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="text-sm font-medium">{item.q}</span>
      </button>
      {open && (
        <div className="pl-7 pb-4 text-sm text-muted-foreground leading-relaxed">
          {item.a}
        </div>
      )}
    </div>
  );
}

function SectionCard({ section, defaultOpen }: { section: HelpSection; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const Icon = section.icon;
  const card = useRef<HTMLDivElement>(null);
  const linkedTo = useLocationProperty(() => window.location.hash) === `#${section.id}`;
  useEffect(() => {
    if (!linkedTo) return;
    setOpen(true);
    // Scroll once the section has opened, or the page is too short to reach it.
    const frame = requestAnimationFrame(() => card.current?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [linkedTo]);
  return (
    <Card ref={card} id={section.id} className="scroll-mt-20 overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center gap-3 px-5 py-4 text-left hover:bg-slate-50/50 transition-colors"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", section.color)}>
          <Icon className="w-4 h-4" />
        </div>
        <span className="flex-1 font-semibold text-sm">{section.title}</span>
        <span className="text-xs text-muted-foreground mr-2">{section.items.length} topics</span>
        <ChevronDown className={cn("w-4 h-4 text-muted-foreground transition-transform shrink-0", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-5 border-t border-border/50">
          {section.items.map((item, i) => (
            <AccordionItem key={i} item={item} />
          ))}
        </div>
      )}
    </Card>
  );
}

export default function HelpPage() {
  const { profile } = useAuth();
  const role = profile?.role ?? "technician";
  const isTechnician = role === "technician";

  const visibleSections = sections.filter(
    (s) => !s.roles || s.roles.includes(role)
  );

  const { data: partnerProducts = [] } = useQuery<PartnerProduct[]>({
    queryKey: ["partner-products", "help"],
    queryFn: async () => {
      const res = await fetch("/api/partner-products?placement=help&limit=3");
      if (!res.ok) return [];
      return res.json() as Promise<PartnerProduct[]>;
    },
    staleTime: 5 * 60_000,
  });

  const trackPartnerClick = (id: string) => {
    void fetch(`/api/partner-products/${id}/click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ placement_key: "help", meta: { source: "help_page" } }),
      keepalive: true,
    }).catch(() => {});
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-display font-bold text-foreground flex items-center gap-2">
          <HelpCircle className="w-7 h-7 text-primary" />
          User Guide
        </h1>
        <p className="text-muted-foreground mt-1">
          {isTechnician
            ? "Everything you need to know as a TradeWorkDesk technician."
            : "Everything you need to get up and running with TradeWorkDesk."}
        </p>
      </div>

      {!isTechnician && (
        <Card className="p-5 border-primary/20 bg-primary/5">
          <h2 className="text-sm font-semibold text-primary mb-3 flex items-center gap-2">
            <Rocket className="w-4 h-4" /> Quick Start Checklist
          </h2>
          <div className="space-y-2">
            <Link href="/getting-started" className="flex items-center gap-2.5 text-sm text-primary hover:underline">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Open comprehensive Getting Started guide
            </Link>
            {[
              { label: "Set up company profile", href: "/admin/company-settings" },
              { label: "Add your first customer", href: "/customers" },
              { label: "Book your first job", href: "/jobs" },
              { label: "Turn on customer reminders", href: "/admin/company-settings?tab=notifications" },
              { label: "Launch website basics", href: "/website" },
              { label: "Check traffic and lead analytics", href: "/website/analytics" },
              { label: "Set up payment provider (optional)", href: "/admin/company-settings?tab=finance&financeTab=payments" },
              { label: "Invite your team (optional)", href: "/admin/company-settings?tab=team&teamTab=team" },
              { label: "Connect an AI assistant (optional, early access)", href: "/help#ai-assistant" },
            ].map((item) => (
              <Link key={item.href} href={item.href} className="flex items-center gap-2.5 text-sm text-primary hover:underline">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {item.label}
              </Link>
            ))}
          </div>
        </Card>
      )}

      <div className="space-y-3">
        {visibleSections.map((section, i) => (
          <SectionCard key={section.id} section={section} defaultOpen={i === 0} />
        ))}
      </div>

      {!isTechnician && partnerProducts.length > 0 && (
        <Card className="p-5 border-border bg-background">
          <div className="flex items-center gap-2 mb-3">
            <Settings2 className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold">Recommended Partners</h2>
          </div>
          <div className="space-y-3">
            {partnerProducts.map((product) => (
              <div key={product.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{product.name}</p>
                    {product.partner_name ? (
                      <p className="text-xs text-muted-foreground">by {product.partner_name}</p>
                    ) : null}
                    <p className="text-sm text-muted-foreground mt-1">{product.description_short}</p>
                    <p className="text-xs text-muted-foreground mt-2">{product.disclosure_text || "We may earn a commission if you buy through this link."}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    asChild
                  >
                    <a
                      href={product.partner_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => trackPartnerClick(product.id)}
                    >
                      {product.cta_label || "Learn more"}
                      <ExternalLink className="w-3 h-3 ml-1" />
                    </a>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="p-5 text-center border-slate-200 bg-slate-50">
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Can't find what you're looking for?{" "}
            <a href="mailto:support@tradeworkdesk.co.uk" className="text-primary hover:underline font-medium">
              Contact support
            </a>
          </p>
          <p className="text-sm text-muted-foreground">
            Need a form template that does not exist yet?{" "}
            <Link
              href="/support?prefill=form_request&category=feature_request&priority=normal&subject=Form%20Request%3A%20New%20Job%20Form&body=Form%20needed%3A%0A%0ARequired%20fields%3A%0A-%20%0A%0ACompliance%20or%20standards%20needed%3A%0A-%20%0A%0ANotes%3A%0A-%20"
              className="text-primary hover:underline font-medium"
            >
              Submit a Form Request ticket
            </Link>
          </p>
        </div>
      </Card>
    </div>
  );
}
