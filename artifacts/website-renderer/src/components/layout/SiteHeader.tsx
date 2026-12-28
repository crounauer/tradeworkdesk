
"use client";

import React, { useState } from "react";
import type { SitePage } from "@/lib/api";
import Link from "next/link";
import { ensureAccessibleTextColor } from "@/lib/theme";
import { resolveSiteTheme } from "@/lib/siteTheme";
import { buildPageHierarchy, type HierarchyPage } from "@/lib/page-hierarchy";

interface CompanyInfo {
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  county?: string | null;
  gas_safe_number?: string | null;
  oftec_number?: string | null;
}

interface Props {
  siteName: string;
  logoUrl: string | null;
  pages: SitePage[];
  theme: Record<string, unknown>;
  headerContent?: Record<string, unknown> | null;
  templateSlug?: string;
  company?: CompanyInfo | null;
  basePath?: string;
  previewToken?: string;
  showTopBar?: boolean;
}

function readHeaderString(content: Record<string, unknown> | null | undefined, keys: string[], fallback = ""): string {
  if (!content) return fallback;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(content, key)) continue;
    const value = content[key];
    if (typeof value === "string") return value.trim();
  }
  return fallback;
}

export default function SiteHeader({ siteName, logoUrl, pages, theme, headerContent, templateSlug, company, basePath, previewToken, showTopBar = true }: Props) {
  const isModernTrade = String(templateSlug || "").toLowerCase() === "modern-trade";
  const isLocalPlumbingPro = String(templateSlug || "").toLowerCase() === "local-plumbing-pro";
  const normalizedTheme = resolveSiteTheme(theme, templateSlug);
  const navBg = normalizedTheme.navBackground;
  const navText = ensureAccessibleTextColor(navBg, normalizedTheme.navText);
  const accent = normalizedTheme.accentColor;
  const headingFont = typeof theme?.heading_font_family === "string" ? theme.heading_font_family : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const navTree = buildPageHierarchy(pages);

  function pageHref(page: SitePage): string {
    const isHomePage = page.page_type === "home" || String(page.slug || "").replace(/^\/+/, "") === "home";
    if (basePath) {
      const slug = isHomePage ? "/" : (page.slug.startsWith("/") ? page.slug.slice(1) : page.slug);
      const tokenParam = previewToken ? `&token=${previewToken}` : "";
      if (slug === "/") return previewToken ? `${basePath}?token=${previewToken}` : basePath;
      return `${basePath}?page=${encodeURIComponent(slug)}${tokenParam}`;
    }
    return isHomePage ? "/" : (page.slug.startsWith("/") ? page.slug : `/${page.slug}`);
  }

  function renderDesktopNavItems(items: HierarchyPage[], textColor: string) {
    return items.map((page) => {
      const hasChildren = page.children.length > 0;
      return (
        <li key={page.id} style={{ position: "relative" }}>
          <Link href={pageHref(page)} style={{ padding: "8px 13px", borderRadius: 4, textDecoration: "none", color: textColor, fontWeight: 600, fontSize: "0.9375rem", display: "block", opacity: 0.95 }}>
            {page.nav_label || page.title}
          </Link>
          {hasChildren ? (
            <ul className="twd-nav-children" style={{ listStyle: "none", margin: 0, padding: "8px 0", position: "absolute", left: 0, top: "100%", minWidth: 220, background: "#ffffff", border: "1px solid rgba(15,23,42,0.08)", borderRadius: 10, boxShadow: "0 12px 24px rgba(15,23,42,0.12)", display: "none" }}>
              {page.children.map((child) => (
                <li key={child.id}>
                  <Link href={pageHref(child)} style={{ display: "block", padding: "10px 14px", textDecoration: "none", color: "#334155", fontWeight: 500, fontSize: "0.9rem" }}>
                    {child.nav_label || child.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      );
    });
  }

  function renderMobileNavItems(items: HierarchyPage[], textColor: string, depth = 0): React.ReactNode {
    return items.map((page) => (
      <li key={page.id}>
        <Link href={pageHref(page)} onClick={() => setMenuOpen(false)} style={{ display: "block", padding: "12px 24px", paddingLeft: `${24 + depth * 18}px`, color: textColor, textDecoration: "none", fontWeight: depth === 0 ? 600 : 500, opacity: depth === 0 ? 1 : 0.9 }}>
          {page.nav_label || page.title}
        </Link>
        {page.children.length > 0 ? (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {renderMobileNavItems(page.children, textColor, depth + 1)}
          </ul>
        ) : null}
      </li>
    ));
  }

  const homeHref = basePath ? (previewToken ? `${basePath}?token=${previewToken}` : basePath) : "/";
  const contactPage = pages.find((p) => p.page_type === "contact" || p.slug?.includes("contact"));
  const ctaHref = contactPage ? pageHref(contactPage) : (basePath ? `${basePath}?page=contact${previewToken ? `&token=${previewToken}` : ""}` : "/contact");
  const configuredLogoText = readHeaderString(headerContent, ["logoText", "logo_text"], "");
  const headerLogoText = !configuredLogoText || configuredLogoText.toLowerCase() === "your business"
    ? siteName
    : configuredLogoText;
  const headerPhone = company?.phone || readHeaderString(headerContent, ["phone", "header_phone"], "");
  const headerCtaLabel = readHeaderString(headerContent, ["ctaLabel", "cta_label"], "Call Now");
  const configuredHeaderCtaHref = readHeaderString(headerContent, ["ctaHref", "cta_url", "cta_href"], ctaHref);
  const headerCtaHref = configuredHeaderCtaHref === "#contact" ? ctaHref : configuredHeaderCtaHref;
  const hasHeaderCta = Boolean(headerCtaLabel && headerCtaHref);
  const topBarScheduleText = readHeaderString(headerContent, ["scheduleText", "schedule_text"], "");
  const topBarLocationText = readHeaderString(headerContent, ["locationText", "location_text"], "");

  // Slightly darker shade for top bar
  const topBarBg = navBg + "dd";

  const hasTopBar = !isModernTrade && showTopBar && !!(topBarScheduleText || topBarLocationText || company?.phone || company?.email || company?.gas_safe_number || company?.oftec_number);

  if (isLocalPlumbingPro) {
    const topBarText = navText;
    const mainNavText = navText;
    const ctaBg = accent;
    const ctaText = ensureAccessibleTextColor(accent, "#ffffff");
    const ctaBorder = normalizedTheme.borderColor;
    // Keeps the top bar a shade off the nav whatever colour the tenant picks.
    const topBarShade = "inset 0 0 0 100vmax rgba(15,31,61,0.05)";

    return (
      <header style={{ position: "sticky", top: 0, zIndex: 50 }}>
        <style>{`
          .snav-desktop { display: flex !important; }
          .snav-phone { display: flex !important; }
          .snav-hamburger { display: none !important; }
          .snav-mobile { display: none; }
          .snav-topbar { display: block; }
          nav ul li:hover > .twd-nav-children { display: block !important; }
          @media (max-width: 900px) {
            .snav-topbar { display: none !important; }
            .snav-desktop { display: none !important; }
            .snav-phone { display: none !important; }
            .snav-hamburger { display: block !important; }
            .snav-mobile.open { display: block !important; }
          }
        `}</style>

        {showTopBar && (topBarScheduleText || topBarLocationText || headerPhone) ? (
          <div className="snav-topbar" style={{ backgroundColor: navBg, color: topBarText, borderBottom: `1px solid ${normalizedTheme.borderColor}`, boxShadow: topBarShade }}>
            <div style={{ maxWidth: 1280, margin: "0 auto", padding: "6px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: "14px", lineHeight: "20px", fontWeight: 400 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 24, color: topBarText, opacity: 0.82 }}>
                {topBarScheduleText ? <span>{topBarScheduleText}</span> : null}
                {topBarLocationText ? <span>{topBarLocationText}</span> : null}
              </div>
              <div style={{ color: accent, fontWeight: 700 }}>
                {headerPhone ? (
                  <a href={`tel:${headerPhone.replace(/\s/g, "")}`} style={{ color: "inherit", textDecoration: "none", fontWeight: "inherit" }}>
                    {headerPhone}
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        <div style={{ backgroundColor: navBg, color: navText, borderBottom: `1px solid ${normalizedTheme.borderColor}`, boxShadow: "0 1px 0 rgba(15,31,61,0.06)" }}>
          <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 24px", display: "flex", alignItems: "center", justifyContent: "space-between", height: 72 }}>
            <Link href={homeHref} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: navText, flexShrink: 0 }}>
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logoUrl} alt={headerLogoText} style={{ height: 42, objectFit: "contain" }} />
              ) : (
                <div style={{ fontWeight: 800, fontSize: "1.25rem", letterSpacing: "-0.02em", color: navText, fontFamily: headingFont }}>{headerLogoText ? `🔧 ${headerLogoText}` : "🔧"}</div>
              )}
            </Link>

            <nav className="snav-desktop" aria-label="Main navigation" style={{ flex: 1, justifyContent: "center" }}>
              <ul style={{ display: "flex", gap: 2, listStyle: "none", margin: 0, padding: 0 }}>
                {renderDesktopNavItems(navTree, mainNavText)}
              </ul>
            </nav>

            {hasHeaderCta ? (
              <div className="snav-phone" style={{ alignItems: "center", gap: 14, flexShrink: 0 }}>
                {headerPhone ? (
                  <a href={`tel:${headerPhone.replace(/\s/g, "")}`} style={{ color: navText, textDecoration: "none", fontWeight: 700, fontSize: "0.875rem", whiteSpace: "nowrap" }}>
                    {headerPhone}
                  </a>
                ) : null}
                <a href={headerCtaHref} style={{ padding: "8px 16px", backgroundColor: ctaBg, color: ctaText, borderRadius: 10, textDecoration: "none", fontWeight: 700, fontSize: "0.875rem", border: `1px solid ${ctaBorder}` }}>
                  {headerCtaLabel}
                </a>
              </div>
            ) : null}

            <button
              className="snav-hamburger"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              style={{ background: "none", border: "none", cursor: "pointer", padding: 8, color: navText, fontSize: "1.5rem" }}
            >
              {menuOpen ? "✕" : "☰"}
            </button>
          </div>

          <nav role="navigation" aria-label="Mobile navigation" className={`snav-mobile${menuOpen ? " open" : ""}`} style={{ backgroundColor: navBg, borderTop: `1px solid ${normalizedTheme.borderColor}` }}>
            <ul style={{ listStyle: "none", margin: 0, padding: "8px 0 16px" }}>
              {renderMobileNavItems(navTree, mainNavText)}
              {hasHeaderCta ? (
                <li style={{ padding: "12px 24px" }}>
                  <a href={headerCtaHref} onClick={() => setMenuOpen(false)} style={{ display: "inline-block", padding: "10px 20px", backgroundColor: ctaBg, color: ctaText, borderRadius: 10, textDecoration: "none", fontWeight: 700 }}>
                    {headerCtaLabel}
                  </a>
                </li>
              ) : null}
            </ul>
          </nav>
        </div>
      </header>
    );
  }

  return (
    <header style={{ position: isModernTrade ? "relative" : "sticky", top: 0, zIndex: 50 }}>
      <style>{`
        .snav-desktop { display: flex !important; }
        .snav-phone { display: flex !important; }
        .snav-hamburger { display: none !important; }
        .snav-mobile { display: none; }
        nav ul li:hover > .twd-nav-children { display: block !important; }
        @media (max-width: 900px) {
          .snav-desktop { display: none !important; }
          .snav-phone { display: none !important; }
          .snav-hamburger { display: block !important; }
          .snav-mobile.open { display: block !important; }
        }
      `}</style>

      {/* Top info bar */}
      {hasTopBar && (
        <div style={{ backgroundColor: topBarBg, color: navText, fontSize: "0.8rem", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
          <div style={{ maxWidth: 1200, margin: "0 auto", padding: "5px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 18, opacity: 0.8 }}>
              {topBarScheduleText && <span>{topBarScheduleText}</span>}
              {topBarLocationText && <span>{topBarLocationText}</span>}
              {company?.email && (
                <a href={`mailto:${company.email}`} style={{ color: navText, textDecoration: "none", display: "flex", alignItems: "center", gap: 5 }}>
                  <span>✉</span> {company.email}
                </a>
              )}
                            {company?.phone && (
                              <a href={`tel:${company.phone.replace(/\s/g, "")}`} style={{ color: navText, textDecoration: "none", display: "flex", alignItems: "center", gap: 5 }}>
                                <span>📞</span> {company.phone}
                              </a>
                            )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 16, opacity: 0.8 }}>
              {company?.gas_safe_number && <span>Gas Safe: {company.gas_safe_number}</span>}
              {company?.gas_safe_number && company?.oftec_number && <span>·</span>}
              {company?.oftec_number && <span>OFTEC: {company.oftec_number}</span>}
            </div>
          </div>
        </div>
      )}

      {/* Main nav */}
      <div style={{ backgroundColor: navBg, color: navText, boxShadow: isModernTrade ? "0 1px 0 rgba(15,23,42,0.08)" : "0 2px 10px rgba(0,0,0,0.25)", borderBottom: isModernTrade ? "1px solid #e2e8f0" : "none" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 24px", display: "flex", alignItems: "center", justifyContent: "space-between", height: 68 }}>

          {/* Logo */}
          <Link href={homeHref} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: navText, flexShrink: 0 }}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={headerLogoText} style={{ height: 44, objectFit: "contain" }} />
            ) : (
              <div style={{ width: 36, height: 36, backgroundColor: accent, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.125rem", color: isModernTrade ? "#0f172a" : "#fff" }}>🔧</div>
            )}
            {headerLogoText ? <span style={{ fontWeight: 700, fontSize: "1.0625rem", lineHeight: 1.2, maxWidth: 200, fontFamily: headingFont }}>{headerLogoText}</span> : null}
          </Link>

          {/* Desktop nav links */}
          <nav className="snav-desktop" aria-label="Main navigation" style={{ flex: 1, justifyContent: "center" }}>
            <ul style={{ display: "flex", gap: 2, listStyle: "none", margin: 0, padding: 0 }}>
              {renderDesktopNavItems(navTree, navText)}
            </ul>
          </nav>

          {/* Phone + CTA */}
          <div className="snav-phone" style={{ alignItems: "center", gap: 14, flexShrink: 0 }}>
            {headerPhone && (
              <a href={`tel:${headerPhone.replace(/\s/g, "")}`} style={{ color: navText, textDecoration: "none", fontWeight: 600, fontSize: "0.875rem", whiteSpace: "nowrap", opacity: 0.9 }}>
                {headerPhone}
              </a>
            )}
            {hasHeaderCta ? (
              <a href={headerCtaHref} style={{ padding: "9px 20px", backgroundColor: accent, color: isModernTrade ? "#0f172a" : "#fff", borderRadius: 6, textDecoration: "none", fontWeight: 700, fontSize: "0.9375rem", whiteSpace: "nowrap" }}>
                {headerCtaLabel}
              </a>
            ) : null}
          </div>

          {/* Hamburger */}
          <button
            className="snav-hamburger"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 8, color: navText, fontSize: "1.5rem" }}
          >
            {menuOpen ? "✕" : "☰"}
          </button>
        </div>

        {/* Mobile menu */}
        <nav role="navigation" aria-label="Mobile navigation" className={`snav-mobile${menuOpen ? " open" : ""}`} style={{ backgroundColor: navBg, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
          <ul style={{ listStyle: "none", margin: 0, padding: "8px 0 16px" }}>
            {renderMobileNavItems(navTree, navText)}
            {headerPhone && (
              <li style={{ padding: "12px 24px" }}>
                <a href={`tel:${headerPhone.replace(/\s/g, "")}`} style={{ color: accent, fontWeight: 700, textDecoration: "none", fontSize: "1.125rem" }}>
                  📞 {headerPhone}
                </a>
              </li>
            )}
            {hasHeaderCta ? (
              <li style={{ padding: "12px 24px" }}>
                <a href={headerCtaHref} onClick={() => setMenuOpen(false)} style={{ display: "inline-block", padding: "10px 20px", backgroundColor: accent, color: "#fff", borderRadius: 6, textDecoration: "none", fontWeight: 600 }}>
                  {headerCtaLabel}
                </a>
              </li>
            ) : null}
          </ul>
        </nav>
      </div>
    </header>
  );
}
