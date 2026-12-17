export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  author: string;
  authorRole: string;
  publishedAt: string;
  updatedAt: string;
  readingTimeMinutes: number;
  category: string;
  body: string;
}

export const blogPosts: BlogPost[] = [
  {
    slug: "how-to-go-paperless-as-a-gas-engineer",
    title: "How to Go Paperless as a Gas Engineer",
    description:
      "A practical guide for gas engineers ready to ditch paper records and move to digital job management. Covers Gas Safe compliance, choosing software, and getting your team on board.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2025-09-12",
    updatedAt: "2026-01-15",
    readingTimeMinutes: 7,
    category: "Guides",
    body: `Going paperless is no longer a nice-to-have for gas engineers — it's becoming essential. Between rising customer expectations, tightening compliance requirements, and the sheer hassle of managing filing cabinets full of service records, the case for digital has never been stronger.

## Why Paper Records Are a Liability

Every gas engineer knows the drill: you finish a job, fill out the paperwork in the van, and file it when you get back to the office — if you remember. Paper records get lost, damaged, and misfiled. Worse, when Gas Safe inspectors come calling, you need to produce records quickly or face consequences.

Paper also slows you down. Searching through folders for a customer's service history, chasing signatures and photocopying certificates creates work that is easy to overlook when every task is recorded in a different place.

### The real cost of paper

- **Time**: Manual data entry, filing, and retrieval eat into billable hours
- **Errors**: Illegible handwriting leads to wrong part numbers, missed details
- **Compliance risk**: Lost records mean you can't prove work was completed to standard
- **Customer experience**: Customers expect digital receipts and instant access to their records

## What Records Must Be Digital

Under current Gas Safe regulations, you must retain records of all gas work for at least two years. While there's no requirement to store them digitally, electronic records are accepted and often preferred during inspections because they're searchable and verifiable.

Key records to digitise:

1. **Service and maintenance records** — including CP12/landlord certificates
2. **Breakdown reports** — documenting faults found and work carried out
3. **Commissioning records** — for new installations
4. **Risk assessments** — especially for oil tank installations
5. **Customer signatures** — digital signatures are legally valid under UK law

## Choosing the Right Software

Not all job management software is built for gas engineers. Here's what to look for:

### Must-have features

- **Pre-built gas forms** — Service records, breakdown reports, and commissioning forms that match industry standards
- **Digital signatures** — Capture customer sign-off on site
- **Photo and file attachments** — Document the job visually
- **Offline access** — You can't rely on mobile signal in every boiler cupboard
- **Customer and property records** — Link jobs to specific addresses and appliances

### Nice-to-have features

- Automatic PDF generation for customer certificates
- Integration with accounting software
- Team scheduling and job assignment
- Parts inventory tracking

### What to avoid

- Generic field service apps that don't understand gas industry requirements
- Software that forces you into long contracts
- Platforms without UK-based support

## Getting Your Team On Board

The biggest barrier to going paperless isn't the technology — it's people. Here's how to make the transition smooth:

1. **Start with one form**: Don't try to digitise everything at once. Pick your most-used form (usually the service record) and get comfortable with it
2. **Run paper and digital in parallel**: Keep paper as a backup for the first month while everyone learns
3. **Make it mandatory**: Set a hard date when paper forms stop being accepted. Without a deadline, adoption stalls
4. **Lead by example**: If you're the boss, use the app first. Engineers follow what management does

## Frequently Asked Questions

**Is a digital signature legally valid in the UK?**
Yes. Under the Electronic Communications Act 2000 and the eIDAS regulation, electronic signatures are legally binding in the UK for most contracts and service records.

**Can Gas Safe inspectors accept digital records?**
Yes. Gas Safe Register accepts electronic records during inspections. Digital records are often easier to review because they're searchable and consistently formatted.

**What if I don't have mobile signal on site?**
Good job management software works offline and syncs when you're back in signal. Always check this before choosing a platform.

**How long does it take to go fully paperless?**
Most small teams (1-5 engineers) can transition within 4-6 weeks. Larger teams may take 2-3 months for full adoption.`,
  },
  {
    slug: "gas-safe-record-keeping-guide",
    title: "Gas Safe Record Keeping: What Engineers Must Know",
    description:
      "Everything gas engineers need to know about Gas Safe record keeping requirements, retention periods, and how to stay compliant during inspections.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2025-10-03",
    updatedAt: "2026-02-10",
    readingTimeMinutes: 6,
    category: "Compliance",
    body: `Record keeping is one of the most important — and most overlooked — responsibilities for Gas Safe registered engineers. Getting it wrong can result in formal warnings, conditions on your registration, or in serious cases, removal from the Gas Safe Register entirely.

## What Gas Safe Requires

Gas Safe Register requires all registered engineers to maintain accurate records of gas work carried out. This isn't optional guidance — it's a condition of your registration.

### Minimum record requirements

For every gas job you complete, you must record:

- **Customer name and address** — including the specific property if a landlord has multiple
- **Date of work** — when the job was carried out
- **Type of work** — service, repair, installation, or inspection
- **Appliance details** — manufacturer, model, type (boiler, fire, cooker, etc.)
- **Results of safety checks** — flue gas readings, gas rate, pressure tests
- **Any defects found** — and the action taken (repair, condemn, advise)
- **Engineer details** — your name, Gas Safe registration number, and ID card number

### Retention periods

You must keep records for a **minimum of two years** from the date the work was completed. However, best practice is to retain records for at least six years to align with:

- The Limitation Act 1980 (six-year statute of limitations for contract disputes)
- Landlord gas safety certificate requirements (annual renewal means historical records are frequently needed)
- Insurance claim timescales

## Common Record Keeping Mistakes

After years of working with gas engineers, these are the most common mistakes we see:

### 1. Incomplete service records

Many engineers record the basics but skip the detail. If you're not recording combustion readings, operating pressures, and visual inspection results, your records won't stand up to scrutiny.

### 2. No audit trail for unsafe situations

When you find an appliance that's Immediately Dangerous (ID) or At Risk (AR), you must document exactly what you found, what action you took, and that you informed the responsible person. A verbal warning isn't enough — it needs to be recorded.

### 3. Failing to link records to properties

Recording work against a customer name but not a specific property address creates problems when landlords have multiple properties. Always record the full address of the property where work was carried out.

### 4. Poor signature management

Customer signatures confirm they've been informed of the results of your work. Without a signature, it's your word against theirs. Digital signatures are now widely accepted and create a cleaner audit trail.

## How to Organise Your Records

The most effective approach is to organise records by **property**, not by customer or date. Here's why:

- Gas Safe inspectors will ask about work at a specific property
- Landlords need records linked to specific rental addresses
- Appliance history is tied to the property, not the person

A good structure looks like:

**Customer → Property → Appliance → Job records**

This hierarchy means you can instantly find every piece of work done at a property, on a specific appliance, in chronological order.

## Preparing for a Gas Safe Inspection

When Gas Safe calls, they'll typically want to see:

1. Records of recent work (last 6-12 months)
2. Evidence that unsafe situations were handled correctly
3. That your records match what's physically on site
4. Completed documentation for any installations

Having organised, searchable digital records makes inspections faster and less stressful. Inspectors appreciate engineers who can pull up records instantly rather than rummaging through a van full of carbon copies.

## Frequently Asked Questions

**Can I keep records on my phone?**
Yes, provided they're backed up and you can produce them when required. Cloud-based systems are ideal because they're accessible from any device and automatically backed up.

**Do I need to keep records for work I didn't charge for?**
Yes. If you carried out gas work, it must be recorded regardless of whether you charged for it. This includes warranty callbacks and goodwill visits.

**What happens if I lose my records?**
If you can't produce records during a Gas Safe inspection, it may result in a formal warning or conditions placed on your registration. In repeated cases, it could lead to removal from the register.

**Are digital records accepted by Gas Safe?**
Yes. Gas Safe Register accepts electronic records and many inspectors prefer them because they're typically more complete and easier to review.`,
  },
  {
    slug: "best-software-for-heating-engineers",
    title: "Best Software for Heating Engineers in 2025",
    description:
      "A comparison of the top job management software options for heating engineers in 2025. What to look for, what to avoid, and how to choose the right platform for your business.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2025-11-15",
    updatedAt: "2026-03-01",
    readingTimeMinutes: 8,
    category: "Reviews",
    body: `Finding the right software for a heating and plumbing business isn't straightforward. Most job management platforms are built for general field service — electrical, HVAC, landscaping — and don't understand the specific needs of gas, oil, and heat pump engineers or plumbers working in the UK market.

## What Heating Engineers Actually Need

Before comparing platforms, it's worth being clear about what a heating engineer's day-to-day actually looks like, because this drives the requirements:

### Daily workflow
1. Receive job details (customer call, landlord request, or scheduled service)
2. Travel to site with relevant history and appliance details
3. Carry out work — service, repair, or install
4. Complete paperwork — service records, safety checks, commissioning forms
5. Get customer sign-off
6. Update job status and move to next job

### Industry-specific needs
- **Gas Safe compliant forms** — Service records, breakdown reports, and commissioning records that meet regulatory standards
- **Appliance tracking** — Record make, model, GC number, and location for every appliance serviced
- **Landlord gas safety certificates** — Annual CP12 certificates linked to properties
- **Oil industry forms** — OFTEC-compliant records for oil boiler engineers
- **Heat pump documentation** — As the industry shifts, MCS-compliant commissioning records are increasingly important

## Key Features to Evaluate

### 1. Job management
At minimum, you need to be able to create, assign, schedule, and track jobs. Look for software that lets you see all jobs at a glance, filter by status, and drill into details without excessive clicking.

### 2. Customer and property records
A centralised database of customers, their properties, and the appliances at each property is essential. This saves time on repeat visits and gives you instant access to service history.

### 3. Digital forms
This is where most generic software falls short. You need forms that are specifically designed for gas work — not generic "inspection" templates that require customisation. Pre-built forms save hours of setup time and ensure consistency.

### 4. Mobile experience
Engineers live on their phones. The software must work well on mobile devices, load quickly, and ideally work offline for sites with poor signal.

### 5. Reporting
Being able to generate reports — jobs completed, revenue per month, overdue services — helps you manage the business, not just the jobs.

### 6. Team features
If you have more than one engineer, you need job assignment, user roles (admin vs technician), and visibility into who's doing what.

## What to Avoid

**Long contracts**: Monthly rolling is standard now. Any platform asking for 12+ month commitments is a red flag.

**Per-engineer pricing that scales aggressively**: Some platforms are cheap for one user but become expensive quickly. Check the 5-user and 10-user price before committing.

**Overseas support only**: When you're stuck on a form at a customer's house, you need support that understands UK gas regulations, not a chatbot.

**Mandatory hardware**: Some platforms try to sell tablets or other hardware. Your engineers already have phones — the software should work on them.

## Making the Switch

If you're currently using paper, spreadsheets, or a generic platform, switching to purpose-built software for heating engineers typically pays for itself within the first month through:

- **Time savings**: less repeated entry and searching when one connected workflow is used
- **Fewer missed follow-ups**: Automated reminders for annual services
- **Better cash flow**: Faster invoicing when jobs are completed digitally
- **Reduced compliance risk**: Complete, consistent records for every job

The key is to choose a platform that was built specifically for your trade, not adapted from a general-purpose tool.

## Frequently Asked Questions

**How much should I expect to pay?**
Compare the current public price, user limits, add-ons, implementation work and migration support. Verify total first-year cost in writing rather than relying on an old price comparison.

**Can I import my existing customer data?**
Most modern platforms support CSV imports for customer data. Some also offer migration assistance to help you bring across property and appliance records.

**Do I need to train my team?**
Good software should be intuitive enough that basic training takes less than an hour. If a platform requires days of training, it's probably too complex for field use.

**What about GDPR compliance?**
Any UK-based platform should handle GDPR compliance for you, including secure data storage, data retention policies, and customer data export/deletion capabilities.`,
  },
  {
    slug: "managing-boiler-service-contracts",
    title: "How to Manage Boiler Service Contracts More Efficiently",
    description:
      "Practical tips for heating companies on managing annual boiler service contracts, reducing missed appointments, and improving customer retention.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2025-12-08",
    updatedAt: "2026-02-20",
    readingTimeMinutes: 6,
    category: "Business",
    body: `Service contracts are the bread and butter of most heating engineering businesses. A well-managed contract book provides predictable revenue, keeps your engineers busy during quiet periods, and builds long-term customer relationships. But managing hundreds or thousands of annual service dates manually is where many businesses struggle.

## The Service Contract Challenge

The basic maths are simple: if you service 500 boilers annually, that's roughly 10 per week, every week. Each one needs to be scheduled within a reasonable window of its due date, confirmed with the customer, completed, and invoiced.

In practice, this means:

- Tracking 500+ service dates across multiple engineers
- Sending reminders to customers 4-6 weeks before their service is due
- Dealing with cancellations, reschedules, and no-access situations
- Ensuring no services fall through the cracks
- Managing the paperwork for each completed service

### What goes wrong

Most heating companies that struggle with contract management fall into one of these traps:

1. **Relying on memory or a wall calendar** — Works until you reach about 50 contracts, then services start getting missed
2. **Spreadsheet overload** — Excel can track dates, but it can't send reminders, assign jobs to engineers, or store service records
3. **No-access black holes** — When a customer doesn't answer, the job gets pushed back indefinitely and eventually forgotten
4. **Seasonal bunching** — If most customers signed up in autumn, you're overwhelmed October-December and quiet in spring

## Building a Better System

### 1. Centralise your service dates

Every contract should live in one system — not split between a diary, a spreadsheet, and your memory. Each entry needs:

- Customer name and contact details
- Property address
- Appliance details (make, model, type)
- Last service date
- Next service due date
- Contract type (annual, biannual, landlord)
- Any special notes (parking, access codes, pets)

### 2. Automate reminders

Customers should receive a reminder 4-6 weeks before their service is due, with a second reminder 1-2 weeks before if they haven't responded. This dramatically reduces the time your office staff spend chasing appointments.

### 3. Handle no-access systematically

Create a clear escalation process:

1. **First attempt**: If the customer doesn't respond to reminders, try calling
2. **Second attempt**: Send a letter or text message
3. **Third attempt**: For landlords, notify the letting agent or landlord directly
4. **Final notice**: Record that you've made reasonable attempts to arrange access

Document every step. For landlord properties, this is especially important — they need evidence that they tried to arrange the safety check.

### 4. Spread the load

If your contract book is heavily weighted to certain months, actively work to rebalance it. When customers miss their window, reschedule them to a quieter month rather than cramming them into the next available slot in the busy period.

### 5. Track renewal rates

Your renewal rate tells you how healthy your business is. Set a baseline from your own contract book, monitor the trend and investigate persistent declines:

- Are customers leaving for competitors?
- Is price an issue?
- Are you failing to follow up with non-renewals?

## The Revenue Impact

Good contract management directly affects your bottom line. Consider:

- A missed service is lost booked revenue
- A missed service is also a missed opportunity to identify repair work
- Customers who miss their service are more likely to leave your contract
- Landlords who miss their gas safety check are legally exposed — and will blame you

Calculate the impact using your own service count and average job value. The relevant question is how many contracted visits are due, booked, completed or overdue in the current operating period.

## Frequently Asked Questions

**How far in advance should I schedule annual services?**
Start the scheduling process 6 weeks before the due date. This gives enough time for reminders, responses, and rescheduling if needed.

**What's a good target for same-month completion?**
Aim to complete 90%+ of services in their due month. Anything below 80% suggests your scheduling process needs attention.

**Should I offer multi-year contracts?**
Multi-year contracts with a small discount (5-10%) improve retention and cash flow predictability. They also reduce the admin overhead of annual renewals.

**How do I handle price increases on contracts?**
Communicate price changes 3 months before renewal with a clear explanation. Increases of 3-5% annually are generally accepted without pushback if the service quality is good.`,
  },
  {
    slug: "heat-pump-service-software",
    title: "Heat Pump Service Software: What to Look For",
    description:
      "As heat pumps grow in the UK, engineers need software that handles MCS compliance, commissioning records, and performance monitoring. Here's what to look for.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2026-01-20",
    updatedAt: "2026-03-10",
    readingTimeMinutes: 6,
    category: "Technology",
    body: `Heat-pump installations and servicing add different design, commissioning and evidence requirements to a heating business. Before expanding into this work, confirm the current scheme, certification and manufacturer requirements that apply to the installation, and assess whether the business's record workflow can retain the full chain of evidence.

## Why Heat Pumps Need Different Software

Heat pumps aren't just boilers with a different energy source. They require fundamentally different documentation, commissioning procedures, and ongoing monitoring:

### Different commissioning requirements
A gas boiler commissioning is relatively straightforward — benchmark the appliance, record gas rate and flue readings, job done. Heat pump commissioning involves:

- System design verification (heat loss calculations, emitter sizing)
- Refrigerant circuit checks
- Flow rate measurements
- Performance coefficient calculations (COP)
- MCS compliance documentation
- Noise level assessments
- Customer handover documentation

### MCS compliance
If you're installing heat pumps under the Microgeneration Certification Scheme (MCS) — which you need to be for customers to receive the Boiler Upgrade Scheme grant — your documentation requirements are extensive. MCS auditors will check that your commissioning records are complete and accurate.

### Ongoing performance monitoring
Unlike gas boilers, which are serviced annually with a relatively standard procedure, heat pumps benefit from performance monitoring over time. Tracking seasonal performance factors, energy consumption, and system efficiency helps identify problems before they become failures.

## Essential Features for Heat Pump Software

### 1. MCS-compliant commissioning forms
Your software needs commissioning forms that capture all the data points required for MCS certification. This includes heat loss calculations, design flow temperatures, measured COP, and refrigerant charge verification.

### 2. Heat pump-specific service records
Annual servicing of a heat pump is different from servicing a gas boiler. Your service record forms need fields for:

- Refrigerant pressures and temperatures
- Defrost cycle operation
- Compressor current draw
- Antifreeze concentration
- Filter condition
- Outdoor unit condition and airflow
- System performance vs design parameters

### 3. System design documentation
For MCS compliance, you need to store the original system design alongside the installation records. This includes heat loss calculations, emitter schedules, pipe sizing, and buffer/cylinder specifications.

### 4. Photo documentation
Heat pump installations are complex, and inspectors want to see photographic evidence of key stages. Your software should make it easy to attach and organise photos against specific jobs.

### 5. Integration with existing workflows
Most heating companies won't switch entirely to heat pumps overnight. You need software that handles both gas boiler work and heat pump work in the same system, so you're not running two separate platforms.

## Planning for the Transition

If you're a gas engineer looking to add heat pumps to your offering, here's a practical transition plan:

### Phase 1: Training and certification
Complete your heat pump training (Level 3 Award in the Installation and Maintenance of Heat Pump Systems or equivalent) and apply for MCS certification.

### Phase 2: Software setup
Ensure your job management software can handle heat pump commissioning and service records. If it can't, now is the time to switch to a platform that supports both gas and heat pump work.

### Phase 3: First installations
Start with straightforward retrofit installations (replacing an existing system with an air source heat pump) where the design is simpler. Document everything meticulously — these early records will form your portfolio for MCS audits.

### Phase 4: Scaling
Once you're comfortable with the installation process and documentation, start marketing heat pump services alongside your existing gas work. Your existing customer base is your best source of heat pump leads — they already trust you.

## The Business Case

The commercial case should be assessed with your own installation cost, design time, sales conversion, aftercare demand and current grant rules. Avoid building the decision around an undated national average or incentive amount; check the current scheme terms and calculate the actual margin on your target jobs.

## Frequently Asked Questions

**Do I need separate software for heat pump work?**
No. The best approach is a single platform that handles both gas and heat pump work. This keeps all your customer records, job history, and documentation in one place.

**What training do I need before installing heat pumps?**
At minimum, you need the Level 3 Award in the Installation and Maintenance of Heat Pump Systems. For MCS certification, you'll also need to demonstrate competence through assessed installations.

**Can I use my existing Gas Safe forms for heat pump work?**
No. Heat pump work requires different forms and documentation. Gas Safe forms are specifically for gas appliances. Heat pump commissioning and service records have different data requirements.

**How long does MCS certification take?**
Check the current certification-body timetable before committing customer work. You will need to satisfy the current training, insurance and competence requirements and retain the supporting installation evidence.`,
  },
  {
    slug: "boiler-service-workflow",
    title: "A Practical Boiler-Service Workflow from Booking to Follow-up",
    description:
      "How to connect annual boiler-service bookings, engineer notes, appliance history, records and the next due visit in one controlled workflow.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
    readingTimeMinutes: 8,
    category: "Guides",
    body: `A reliable boiler-service process is more than a calendar reminder. The office needs to know what is due, the engineer needs the current property and appliance history, and the business needs to retain the completed evidence for the next visit. A connected workflow reduces the chance that one of those steps is completed in a separate spreadsheet or inbox and then forgotten.

## 1. Start with the service record, not the diary

Create the recurring requirement against the correct customer, property and appliance. A useful record includes the boiler make and model where known, its location, the last completed service, the next target date and access information. This is stronger than storing a customer name and date in a calendar because the next person handling the job can see the context.

## 2. Review due work as an operating queue

The office should be able to review upcoming, due and overdue work without rebuilding a report. Confirm who owns the follow-up, whether the customer has responded and whether the visit has already been assigned. Keep the job status separate from the service date so a rescheduled visit is not mistaken for a completed service.

## 3. Assign the engineer with the history attached

The assigned job should carry the property address, contact notes, access details, appliance history and any open remedial actions. Before attending, the engineer can confirm which records are relevant instead of searching old email attachments or asking the office for a previous certificate.

## 4. Complete the structured service record

Use a consistent set of fields for the checks and readings relevant to the appliance and fuel type. Attach photographs and notes to the job where they support the record. Engineers remain responsible for deciding what must be recorded and for checking the current applicable requirements.

## 5. Close the job and retain the evidence

After the visit, complete the job, produce any required customer document, record follow-up work and create the invoice where appropriate. The completed record should remain linked to the property and appliance, not stored as a generic document with no relationship to the next visit.

## 6. Plan the next service

Update or retain the next service target and make sure the office knows whether the work is complete, requires remedial action or needs another appointment. A useful workflow ends with a visible next action rather than a green tick on a task.

## Controlling the migration from spreadsheets

Do not attempt to move every historical row before running live work. Start with active customers, upcoming visits and open remedial work. Test one complete route through booking, service record and invoicing. Once the team trusts that path, import older history in stages and keep the spreadsheet read-only for reconciliation.

## Frequently Asked Questions

**Should service dates be stored on the customer or appliance?**
Store the relationship at the most specific useful level. A property can contain several appliances, and each may have a different service history.

**Can I keep using my existing calendar?**
Yes, but decide which system owns the service date and job status. Two editable schedules create a reconciliation task and increase the chance of a missed visit.

**What should I migrate first?**
Start with current and overdue service work, active contracts, open quotations and the records needed to carry out the next visit.`,
  },
  {
    slug: "mcs-heat-pump-documentation-workflow",
    title: "MCS Heat-Pump Documentation Workflow: From Design to Handover",
    description:
      "A first-person guide to organising heat-pump design, installation, commissioning, evidence, customer handover and service history without separate folders for every job.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
    readingTimeMinutes: 9,
    category: "Compliance",
    body: `Heat-pump work produces a chain of evidence rather than a single service sheet. The installer needs to retain the design inputs, installation details, commissioning readings, relevant photographs, handover information and the ongoing service history. Keeping that chain attached to the job makes it easier to review what was designed, what was installed and what was subsequently measured.

## 1. Record the design basis

Start by retaining the customer, property and system design context. Include the relevant heat-loss or design references, emitter assumptions, selected equipment and any constraints that affected the proposal. Do not treat a quotation as a substitute for the technical design documents.

## 2. Convert the accepted design into a job

When work is accepted, carry the approved scope and customer details into the scheduled installation. This prevents the installation team from working from an outdated email or having to reconstruct the system specification from a quote.

## 3. Capture installation evidence

Attach photographs and site notes to the relevant job as the installation progresses. Label evidence clearly enough that another person can identify the component, location or control point without guessing.

## 4. Complete commissioning records

Record the measurements and checks actually taken on the installed system, including the data relevant to the equipment and applicable scheme or manufacturer requirements. The required evidence can change, so the installer should check the current MCS, certification-body and manufacturer guidance rather than relying on an old template.

## 5. Keep handover and service information together

Give the customer the required handover information and retain the record with the installation. Future servicing should expose the original design and commissioning reference points so performance can be assessed against the installed system, not a generic heat-pump checklist.

## 6. Use the history for aftercare

Attach later service visits and performance observations to the same property and system. A connected history helps distinguish a one-off reading from a trend and gives the next engineer the correct background.

## What to demonstrate before choosing software

Ask the vendor to show one complete sample job: accepted quote, planned installation, site evidence, commissioning record, handover file and later service visit. If the demonstration depends on exporting files into separate folders, make the extra workflow visible in your evaluation.

## Frequently Asked Questions

**Does one template prove MCS compliance?**
No. Templates help with consistency, but the installer remains responsible for using current requirements and recording accurate evidence for the installation.

**Should design files be stored with the quote or job?**
They should be accessible from the installation record. The accepted design basis must stay connected to the work that was commissioned and handed over.

**Can gas and heat-pump work share one customer database?**
Yes. That is useful where one business serves both systems, provided the records and job workflow still make the fuel type and required evidence clear.`,
  },
  {
    slug: "cp12-landlord-gas-safety-workflow",
    title: "CP12 Workflow: Organising Landlord Gas-Safety Visits and Evidence",
    description:
      "A practical workflow for CP12 landlord gas-safety enquiries, access, appliance records, engineer completion, certificate delivery and the next annual check.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
    readingTimeMinutes: 8,
    category: "Compliance",
    body: `Landlord gas-safety work has an additional coordination burden: the person arranging access may not be the resident, and the appliances, property, landlord, letting agent and certificate all need to stay connected. A clear CP12 workflow protects the office from losing one of those relationships in a mailbox or calendar entry.

## 1. Separate the property, landlord and occupant

Create or confirm the property first. Record the landlord or managing agent relationship, the current contact route for access and the relevant appliance details. This avoids completing a check under a customer record that is not the property where the work took place.

## 2. Record access attempts

When a visit is arranged, store the agreed date and any access restrictions. If access is not obtained, retain a factual timeline of the attempts and the next action. This gives the office a clear status rather than a note that disappears into an email thread.

## 3. Prepare the job

The engineer should have the property address, access notes, previous appliance history and the scope of the check. A portfolio visit can include several properties, so the job record should make the property and appliance boundary explicit.

## 4. Complete the check and certificate record

Use the current form and process required for the work being carried out. The gas engineer remains responsible for accurate findings, remedial advice and any required communication to the responsible person. Software should support the record; it does not replace professional judgement or legal obligations.

## 5. Deliver and retain the evidence

Send the completed record to the correct recipient and retain it with the property and job. Keep the delivery status visible so the office can distinguish "work completed" from "record received by the customer".

## 6. Plan the next check

Set the next required follow-up from the applicable record and local process. Review overdue or unbooked properties as an operating list rather than expecting staff to remember them from a previous certificate.

## Frequently Asked Questions

**Should a CP12 job belong to the landlord or property?**
The property is the stable operational unit because appliances and access details are tied to it. The landlord or agent is a related contact that may receive documents or arrange access.

**How should no-access visits be recorded?**
Record the attempt, the person contacted, the time and the next action factually. Follow current legal and contractual requirements for notification and rebooking.

**Can one system manage one-off and portfolio work?**
Yes, provided it can retain separate properties, contacts, appliance records and job status. Test a multi-property example before migrating a portfolio.`,
  },
  {
    slug: "gas-safe-records-workflow",
    title: "Gas Safe Records Workflow for Jobs, Appliances and Inspection Evidence",
    description:
      "Organise gas-service, breakdown and commissioning evidence around the customer, property, appliance and job while keeping the engineer's responsibilities explicit.",
    author: "Simon Ruddy",
    authorRole: "Plumber & TradeWorkDesk Founder",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
    readingTimeMinutes: 8,
    category: "Compliance",
    body: `A useful gas-recording workflow starts before the engineer completes a form. The customer, property and appliance must be identified correctly, the job must state the work being carried out, and the completed evidence must remain retrievable after the invoice and follow-up work are closed.

## 1. Confirm the record identity

Use the full property address and the actual appliance being worked on. A customer with multiple properties should not leave the office guessing which system a document belongs to. Record identifying details to the level required for the job and keep older appliance records available when relevant.

## 2. Choose the correct job and form

A service, breakdown, commissioning visit or landlord safety check has different information needs. The selected workflow should make the job type clear and avoid forcing unrelated readings into a generic note field.

## 3. Capture the engineer's observations

Record the measurements, checks, defects, advice and actions that are actually relevant to the work. Photographs and notes should support the structured record rather than replace it. The registered engineer remains responsible for the work, accuracy and compliance of the record.

## 4. Record actions and follow-up

If remedial work is required, distinguish it from the completed service and assign a visible next action. This prevents a quote, return visit or customer communication from being lost after the original job is marked complete.

## 5. Produce and retain the customer record

Issue the appropriate record to the customer or responsible person and retain the completed evidence with the property, appliance and job. Check that the office can find the record later without knowing the original file name or which engineer attended.

## 6. Review the workflow periodically

Forms and requirements can change. Assign an owner to review current Gas Safe and manufacturer guidance, confirm that field labels still reflect the required evidence and test completed documents with sample jobs.

## Frequently Asked Questions

**Does software make a record compliant?**
No. Software can improve structure, consistency and retrievability. The engineer remains responsible for the work and the accuracy and suitability of the resulting record.

**Where should digital records be kept?**
Keep them where they are linked to the correct customer, property, appliance and job, with suitable access controls, backup and export procedures.

**What is the best migration sequence?**
Move active customers and current jobs first. Then bring across recent records and historic documents in manageable batches, checking that the links are correct before retiring the old storage method.`,
  },
];

export function getPostBySlug(slug: string): BlogPost | undefined {
  return blogPosts.find((p) => p.slug === slug);
}

export function getRelatedPosts(currentSlug: string, limit = 3): BlogPost[] {
  const current = getPostBySlug(currentSlug);
  if (!current) return blogPosts.slice(0, limit);
  return blogPosts
    .filter((p) => p.slug !== currentSlug)
    .sort((a, b) => (a.category === current.category ? -1 : 1))
    .slice(0, limit);
}
