import { MarketingLayout } from "@/components/marketing-layout";
import { SEOHead, SITE_URL } from "@/components/seo-head";
import { breadcrumbSchema } from "@/lib/schema";

export default function PrivacyPolicyPage() {
  return (
    <MarketingLayout>
      <SEOHead
        title="Privacy Policy"
        description="TradeWorkDesk privacy policy. How we collect, use, store, and protect your personal data under UK GDPR and the Data Protection Act 2018."
        canonical={`${SITE_URL}/privacy-policy`}
        schema={[
          breadcrumbSchema([
            { name: "Home", url: SITE_URL },
            { name: "Privacy Policy", url: `${SITE_URL}/privacy-policy` },
          ]),
        ]}
      />

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16 md:py-20">
        <h1 className="font-display text-3xl md:text-4xl font-bold text-slate-900 mb-2">Privacy Policy</h1>
        <p className="text-sm text-slate-500 mb-10">Last updated: 30 December 2026</p>

        <details className="desk-contents"><summary>On this page</summary><nav aria-label="On this page"><a href="#section-0">1. Who We Are</a><a href="#section-1">2. What Data We Collect</a><a href="#section-2">3. How We Use Your Data</a><a href="#section-3">4. Data Sharing</a><a href="#section-4">5. Data Retention</a><a href="#section-5">6. Facebook Data and Deletion</a><a href="#section-6">7. Your Rights</a><a href="#section-7">8. Cookies</a><a href="#section-8">9. Security</a><a href="#section-9">10. Changes to This Policy</a><a href="#section-10">11. Complaints</a></nav></details>
        <div className="desk-document prose prose-slate max-w-none space-y-8 text-slate-700 leading-relaxed">
          <section id="section-0">
            <h2 className="font-display text-xl font-bold text-slate-900">1. Who We Are</h2>
            <p>TradeWorkDesk ("we", "us", "our") is operated as a trading name from Scotland and is in the process of being incorporated as Work Desk Digital Group Ltd. We operate the TradeWorkDesk platform at www.tradeworkdesk.co.uk. We are the data controller for the personal data we process through our platform.</p>
            <p>For data protection enquiries, contact us at: privacy@tradeworkdesk.co.uk</p>
          </section>

          <section id="section-1">
            <h2 className="font-display text-xl font-bold text-slate-900">2. What Data We Collect</h2>
            <p>We collect the following categories of personal data:</p>
            <p><strong>Account information:</strong> Name, email address, phone number, company name, and role when you register for an account.</p>
            <p><strong>Customer data:</strong> Names, addresses, phone numbers, and email addresses of your customers that you enter into the platform to manage your boiler service business.</p>
            <p><strong>Job and service records:</strong> Details of jobs, service records, inspection forms, commissioning records, and other work documentation you create through the platform.</p>
            <p><strong>Usage data:</strong> Information about how you use the platform, including pages visited, features used, and session duration.</p>
            <p><strong>Payment information:</strong> When you subscribe to a paid plan, payment details are processed by our payment provider (Stripe). We do not store your full card details on our servers.</p>
          </section>

          <section id="section-2">
            <h2 className="font-display text-xl font-bold text-slate-900">3. How We Use Your Data</h2>
            <p>We use your data for the following purposes:</p>
            <ul className="list-disc pl-6 space-y-1">
              <li>Providing and operating the TradeWorkDesk platform</li>
              <li>Managing your account and subscription</li>
              <li>Sending service-related communications (e.g., billing, security, feature updates)</li>
              <li>Providing customer support</li>
              <li>Improving and developing our platform</li>
              <li>Complying with legal obligations</li>
            </ul>
            <p>Our legal bases for processing under UK GDPR are: performance of a contract (providing the service you've subscribed to), legitimate interests (improving our platform, preventing fraud), and legal obligation (tax and accounting requirements).</p>
          </section>

          <section id="section-3">
            <h2 className="font-display text-xl font-bold text-slate-900">4. Data Sharing</h2>
            <p>We do not sell your personal data. We share data only with:</p>
            <ul className="list-disc pl-6 space-y-1">
              <li><strong>Infrastructure providers:</strong> Our platform is hosted on secure cloud infrastructure within UK/EU data centres</li>
              <li><strong>Payment processor:</strong> Stripe processes payment transactions on our behalf</li>
              <li><strong>Email provider:</strong> We use a third-party email service to send transactional emails</li>
            </ul>
            <p>These providers are bound by data processing agreements and process data only on our instructions.</p>
            <p><strong>AI assistants you connect:</strong> If you or someone in your team connects an AI assistant, such as Claude or ChatGPT, to TradeWorkDesk, the information it looks up is sent to the company that runs that assistant. This can include customer names, addresses, job details, enquiries, and invoice and quote details. We do this only because you asked us to. That company handles the information under your own agreement with it, not on our instructions. You can disconnect an assistant at any time in <strong>My Account</strong>.</p>
          </section>

          <section id="section-4">
            <h2 className="font-display text-xl font-bold text-slate-900">5. Data Retention</h2>
            <p>We retain your account data for as long as your account is active. When you cancel your account, we retain your data for 30 days to allow reactivation, after which it is securely deleted.</p>
            <p>Job records and service documentation are retained for a minimum of 6 years in line with UK limitation periods and industry best practice for gas safety records.</p>
          </section>

          <section id="section-5">
            <h2 className="font-display text-xl font-bold text-slate-900">6. Facebook Data and Deletion</h2>
            <p>If you connect a Facebook Page to TradeWorkDesk, we process the Page name and ID and an encrypted Page access token. We use these details only to connect the Page and publish posts you create or schedule through the platform.</p>
            <p>To remove a Facebook Page connection and its access token from TradeWorkDesk, sign in, open <strong>Social Media</strong>, select <strong>Accounts</strong>, and use the delete (bin) button next to the Facebook Page. You can also ask us to delete Facebook-related data by emailing <a className="underline" href="mailto:privacy@tradeworkdesk.co.uk">privacy@tradeworkdesk.co.uk</a> from your account email and identifying the connected Page.</p>
            <p>Removing a connection deletes the stored Page connection and access token from TradeWorkDesk; it does not delete posts already published to Facebook or remove Facebook's own records. To revoke access on Facebook as well, remove TradeWorkDesk from your Facebook account's Business Integrations settings. You can separately request deletion of other personal data under the rights described below.</p>
          </section>

          <section id="section-6">
            <h2 className="font-display text-xl font-bold text-slate-900">7. Your Rights</h2>
            <p>Under UK GDPR, you have the right to:</p>
            <ul className="list-disc pl-6 space-y-1">
              <li><strong>Access</strong> — Request a copy of the personal data we hold about you</li>
              <li><strong>Rectification</strong> — Request correction of inaccurate data</li>
              <li><strong>Erasure</strong> — Request deletion of your data (subject to legal retention requirements)</li>
              <li><strong>Portability</strong> — Request your data in a machine-readable format</li>
              <li><strong>Restriction</strong> — Request that we limit processing of your data</li>
              <li><strong>Objection</strong> — Object to processing based on legitimate interests</li>
            </ul>
            <p>To exercise any of these rights, contact us at privacy@tradeworkdesk.co.uk. We will respond within 30 days.</p>
          </section>

          <section id="section-7">
            <h2 className="font-display text-xl font-bold text-slate-900">8. Cookies</h2>
            <p>We use essential cookies and local storage to keep you logged in and maintain your session — these are always active and don't require consent. We also use anonymous, first-party analytics to understand site traffic; these only run if you accept them via the cookie banner shown on your first visit. You can decline analytics at any time without affecting how the site works.</p>
          </section>

          <section id="section-8">
            <h2 className="font-display text-xl font-bold text-slate-900">9. Security</h2>
            <p>We implement appropriate technical and organisational measures to protect your data, including:</p>
            <ul className="list-disc pl-6 space-y-1">
              <li>Encryption in transit (TLS/HTTPS) and at rest</li>
              <li>Role-based access controls</li>
              <li>Regular security reviews</li>
              <li>Automated backups</li>
              <li>Segregated infrastructure layers for data services, web delivery, and API runtime</li>
              <li>Production monitoring and controlled deployment workflows</li>
            </ul>
            <p>Our architecture separates responsibilities across dedicated services: managed data/auth systems, edge web delivery, and containerised application APIs. This reduces single points of failure and limits blast radius during incidents.</p>
          </section>

          <section id="section-9">
            <h2 className="font-display text-xl font-bold text-slate-900">10. Changes to This Policy</h2>
            <p>We may update this privacy policy from time to time. Material changes will be communicated via email or a notice in the platform. The "Last updated" date at the top of this page indicates when the policy was last revised.</p>
          </section>

          <section id="section-10">
            <h2 className="font-display text-xl font-bold text-slate-900">11. Complaints</h2>
            <p>If you have concerns about how we handle your data, please contact us first at privacy@tradeworkdesk.co.uk. You also have the right to lodge a complaint with the Information Commissioner's Office (ICO) at ico.org.uk.</p>
          </section>
        </div>
      </div>
    </MarketingLayout>
  );
}
