import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Minus, Plus } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import "./connected-desk.css";

export function DeskMark() {
  return (
    <svg
      width="34"
      height="34"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 19H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h20a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6"
        stroke="currentColor"
        strokeWidth="3.4"
      />
      <path
        d="M8 11h16M16 11v17h-4"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const views = [
  [
    "dash",
    "Schedule",
    "See today’s appointments, who’s going and what needs doing.",
  ],
  [
    "customers",
    "Customers",
    "Keep names, phone numbers and email addresses together.",
  ],
  [
    "invoices",
    "Invoices",
    "Check the amount due and see which invoices have been paid.",
  ],
  [
    "site",
    "Website",
    "Manage your website and check your draft before publishing.",
  ],
];
export function Explorer() {
  return (
    <Tabs className="desk-explorer" id="explore" defaultValue="dash">
      <TabsList aria-label="Explore the software">
        {views.map(([key, title]) => (
          <TabsTrigger key={key} value={key}>
            {title}
          </TabsTrigger>
        ))}
      </TabsList>
      {views.map(([key, title, caption]) => (
        <TabsContent key={key} value={key}>
          <div className="desk-frame">
            <div className="desk-bar">
              <DeskMark />
              TradeWorkDesk <span>Demo workspace</span>
            </div>
            <picture>
              {key === "dash" && (
                <source media="(max-width: 640px)" srcSet="/desk/mobile.webp" />
              )}
              <img
                alt={title + " screen with demonstration data"}
                width="1110"
                height="600"
                src={"/desk/" + key + ".webp"}
              />
            </picture>
            {key === "dash" && (
              <img
                className="desk-phone"
                src="/desk/mobile.webp"
                width="390"
                height="790"
                alt="The same diary on a mobile phone"
              />
            )}
          </div>
          <p>
            {caption}{" "}
            <a href={"/desk/" + key + ".webp"} target="_blank" rel="noreferrer">
              Full view
            </a>
          </p>
        </TabsContent>
      ))}
    </Tabs>
  );
}

function pounds(value: number) {
  return value > 500 ? value / 100 : value;
}
export function Estimate({
  plan,
}: {
  plan: {
    monthly_price: number;
    max_users: number;
    per_user_price: number | null;
  };
}) {
  const [users, set] = useState(2);
  const included = plan.max_users ?? 2;
  const price = pounds(Number(plan.monthly_price));
  const seat = pounds(Number(plan.per_user_price));
  return (
    <div className="desk-estimate">
      <div>
        <h2>What will your team pay?</h2>
        <p>
          £{price.toFixed(2)} includes {included} users. Each extra user costs £
          {seat.toFixed(2)} a month. Prices exclude VAT.
        </p>
        <div className="desk-count">
          <button
            type="button"
            aria-label="Remove a user"
            disabled={users <= 1}
            onClick={() => set(users - 1)}
          >
            <Minus />
          </button>
          <strong>
            {users} {users === 1 ? "user" : "users"}
          </strong>
          <button
            type="button"
            aria-label="Add a user"
            onClick={() => set(users + 1)}
          >
            <Plus />
          </button>
        </div>
      </div>
      <div>
        <output aria-live="polite">
          £{(price + Math.max(0, users - included) * seat).toFixed(2)}
        </output>{" "}
        / month + VAT
        <Link className="desk-btn" href="/register">
          Start free trial <ArrowRight size={18} />
        </Link>
        <p>30 days free. No card required.</p>
      </div>
    </div>
  );
}

export function Workflow() {
  const [step, set] = useState(0);
  const steps = [
    [
      "Website enquiry",
      "Sam sends a boiler service enquiry through your website. Contact forms can create an enquiry in TradeWorkDesk.",
      "site",
    ],
    [
      "Customer",
      "Check Sam’s contact details and add the customer record. Keep the service address with the customer.",
      "customers",
    ],
    [
      "Appointment",
      "Book the service for 8.30 am. The engineer can check the address and job details on their phone.",
      "dash",
    ],
    [
      "Invoice",
      "Once the work is complete, send Sam an invoice and track its payment status.",
      "invoices",
    ],
  ];
  return (
    <section className="desk-wrap desk-flow">
      <div>
        <h2>From first enquiry to final invoice.</h2>
        <p>Follow an example boiler service through the working day.</p>
        {steps.map(([title, copy], i) => (
          <div className="desk-step" key={title}>
            <button
              aria-expanded={i === step}
              aria-controls={"stage" + i}
              onClick={() => set(i)}
            >
              <span>0{i + 1}</span>
              {title}
              <ArrowRight size={18} />
            </button>
            <p id={"stage" + i} hidden={step !== i}>
              {copy}
            </p>
          </div>
        ))}
      </div>
      <img
        width="1110"
        height="600"
        loading="lazy"
        alt={steps[step][0] + " example in TradeWorkDesk"}
        src={"/desk/" + steps[step][2] + ".webp"}
      />
    </section>
  );
}
