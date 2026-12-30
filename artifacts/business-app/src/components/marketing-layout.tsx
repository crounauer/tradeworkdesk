import { type ReactNode, useState, useRef, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Menu, X, ChevronDown } from "lucide-react";
import { DeskMark } from "./connected-desk";

const groups = {
  Product: [
    ["Product overview", "/features"],
    ["Website builder", "/features#website"],
    ["AI assistant", "/features#ai-assistant"],
    ["Scheduling", "/scheduling-software"],
    ["Quoting", "/quoting-software"],
    ["Invoicing", "/invoicing-software"],
  ],
  Industries: [
    ["All industries", "/industries"],
    ["Gas engineers", "/gas-engineer-software"],
    ["Oil engineers", "/oil-engineer-software"],
    ["Heat pump engineers", "/heat-pump-engineer-software"],
    ["Plumbers", "/plumber-software"],
    ["Sole traders", "/sole-trader-software"],
  ],
  Pricing: [],
  Resources: [
    ["Free tools", "/tools"],
    ["Blog", "/blog"],
    ["Compare software", "/alternatives"],
    ["Find a tradesperson", "/find"],
    ["Customer portal", "/portal/login"],
    ["About", "/about"],
    ["Contact", "/contact"],
  ],
};
export function MarketingLayout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { session } = useAuth();
  const [open, toggle] = useState(false);
  const [group, select] = useState("");
  const header = useRef<HTMLElement>(null);
  function close() {
    toggle(false);
    select("");
  }
  useEffect(() => {
    close();
  }, [location]);
  // Pages render after load, so the browser can't find a linked section by itself.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [location]);
  useEffect(() => {
    function outside(e: Event) {
      if (!header.current?.contains(e.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  return (
    <div className="desk min-h-screen flex flex-col bg-white">

      <header
        ref={header}
        className="desk-head"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            header.current
              ?.querySelector<HTMLButtonElement>(
                group ? "#nav-" + group : ".desk-toggle",
              )
              ?.focus();
            if (group) select("");
            else close();
          }
        }}
      >
        <a className="desk-skip" href="#desk-content">Skip to content</a>
        <div className="desk-wrap">
          <Link className="desk-logo" href="/">
            <DeskMark />
            TradeWorkDesk
          </Link>
          <button
            className="desk-toggle"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="desk-nav"
            onClick={() => (open ? close() : toggle(true))}
          >
            {open ? <X /> : <Menu />}
          </button>
          <nav id="desk-nav" aria-label="Main" data-open={open}>
            {Object.entries(groups).map(([name, links]) =>
              links.length ? (
                <div key={name}>
                  <button
                    id={"nav-" + name}
                    aria-expanded={group === name}
                    onClick={() => select(group === name ? "" : name)}
                  >
                    {name}
                    <ChevronDown size={15} />
                  </button>
                  {group === name && (
                    <div className="desk-dropdown">
                      {links.map(([label, url]) => (
                        <a href={url} key={url} onClick={close}>
                          {label}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <Link key={name} href="/pricing">
                  Pricing
                </Link>
              ),
            )}
            {session ? (
              <Link className="desk-btn" href="/">
                Dashboard
              </Link>
            ) : (
              <>
                <Link className="desk-login" href="/login">
                  Log in
                </Link>
                <Link className="desk-btn" href="/register">
                  Start free trial
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main id="desk-content" tabIndex={-1} className="flex-1">{children}</main>

      <footer className="bg-slate-900 text-slate-300">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            <div className="col-span-2 md:col-span-1">
              <div className="flex items-center gap-2.5 mb-4">
                <DeskMark />
                <span className="text-lg font-bold tracking-tight text-white">
                  TradeWorkDesk
                </span>
              </div>
              <p className="text-sm text-slate-200 leading-relaxed">
                Websites and job management for UK trade businesses.
              </p>
            </div>

            <div>
              <h2 className="font-display font-semibold text-white mb-4 text-sm">
                Product
              </h2>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <Link
                    href="/features"
                    className="hover:text-white transition-colors"
                  >
                    Features
                  </Link>
                </li>
                <li>
                  <Link
                    href="/job-management-software-heating-engineers"
                    className="hover:text-white transition-colors"
                  >
                    Job Management
                  </Link>
                </li>
                <li>
                  <Link
                    href="/quoting-software"
                    className="hover:text-white transition-colors"
                  >
                    Quoting
                  </Link>
                </li>
                <li>
                  <Link
                    href="/invoicing-software"
                    className="hover:text-white transition-colors"
                  >
                    Invoicing
                  </Link>
                </li>
                <li>
                  <Link
                    href="/scheduling-software"
                    className="hover:text-white transition-colors"
                  >
                    Scheduling
                  </Link>
                </li>
                <li>
                  <Link
                    href="/tools"
                    className="hover:text-white transition-colors"
                  >
                    Free Tools
                  </Link>
                </li>
                <li>
                  <Link
                    href="/pricing"
                    className="hover:text-white transition-colors"
                  >
                    Pricing
                  </Link>
                </li>
                <li>
                  <Link
                    href="/industries"
                    className="hover:text-white transition-colors"
                  >
                    Industries
                  </Link>
                </li>
                <li>
                  <Link
                    href="/best-job-management-software-for-trades"
                    className="hover:text-white transition-colors"
                  >
                    Best for Trades
                  </Link>
                </li>
                <li>
                  <Link
                    href="/alternatives"
                    className="hover:text-white transition-colors"
                  >
                    Alternatives
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="font-display font-semibold text-white mb-4 text-sm">
                Trades
              </h2>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <Link
                    href="/gas-engineer-software"
                    className="hover:text-white transition-colors"
                  >
                    Gas Engineer Software
                  </Link>
                </li>
                <li>
                  <Link
                    href="/oil-engineer-software"
                    className="hover:text-white transition-colors"
                  >
                    Oil Engineer Software
                  </Link>
                </li>
                <li>
                  <Link
                    href="/heat-pump-engineer-software"
                    className="hover:text-white transition-colors"
                  >
                    Heat Pump Software
                  </Link>
                </li>
                <li>
                  <Link
                    href="/plumber-software"
                    className="hover:text-white transition-colors"
                  >
                    Plumber Software
                  </Link>
                </li>
                <li>
                  <Link
                    href="/landlord-gas-safety-software"
                    className="hover:text-white transition-colors"
                  >
                    Landlord Gas Safety
                  </Link>
                </li>
                <li>
                  <Link
                    href="/sole-trader-software"
                    className="hover:text-white transition-colors"
                  >
                    Sole Trader Software
                  </Link>
                </li>
                <li>
                  <Link
                    href="/heating-company-software"
                    className="hover:text-white transition-colors"
                  >
                    Heating Company Software
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="font-display font-semibold text-white mb-4 text-sm">
                Resources
              </h2>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <Link
                    href="/blog"
                    className="hover:text-white transition-colors"
                  >
                    Blog
                  </Link>
                </li>
                <li>
                  <Link
                    href="/find"
                    className="hover:text-white transition-colors"
                  >
                    Find a Tradesperson
                  </Link>
                </li>
                <li>
                  <Link
                    href="/find/england"
                    className="hover:text-white transition-colors"
                  >
                    Tradespeople in England
                  </Link>
                </li>
                <li>
                  <Link
                    href="/find/scotland"
                    className="hover:text-white transition-colors"
                  >
                    Tradespeople in Scotland
                  </Link>
                </li>
                <li>
                  <Link
                    href="/find/ireland"
                    className="hover:text-white transition-colors"
                  >
                    Tradespeople in Ireland
                  </Link>
                </li>
                <li>
                  <Link
                    href="/about"
                    className="hover:text-white transition-colors"
                  >
                    About
                  </Link>
                </li>
                <li>
                  <Link
                    href="/contact"
                    className="hover:text-white transition-colors"
                  >
                    Contact
                  </Link>
                </li>
                <li>
                  <Link
                    href="/portal/login"
                    className="hover:text-white transition-colors"
                  >
                    Customer Portal
                  </Link>
                </li>
                <li>
                  <Link
                    href="/privacy-policy"
                    className="hover:text-white transition-colors"
                  >
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link
                    href="/terms-of-service"
                    className="hover:text-white transition-colors"
                  >
                    Terms of Service
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-8 border-t border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-sm text-slate-200">
              &copy; {new Date().getFullYear()} TradeWorkDesk. All rights
              reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
