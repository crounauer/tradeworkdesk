"use client";

import type { ComponentType, ReactElement } from "react";
import type { SiteBlock, SiteData, SitePage } from "@/lib/api";
import HeroBlock from "./HeroBlock";
import TextBlock from "./TextBlock";
import ImageBlock from "./ImageBlock";
import CtaBlock from "./CtaBlock";
import ServicesBlock from "./ServicesBlock";
import ServiceRatesBlock from "./ServiceRatesBlock";
import ContactFormBlock from "./ContactFormBlock";
import TestimonialsBlock from "./TestimonialsBlock";
import GalleryBlock from "./GalleryBlock";
import AccreditationsBlock from "./AccreditationsBlock";
import SpacerBlock from "./SpacerBlock";
import WhyChooseUsBlock from "./WhyChooseUsBlock";
import FaqBlock from "./FaqBlock";
import AreasBlock from "./AreasBlock";
import BrandsBlock from "./BrandsBlock";
import FeaturesBarBlock from "./FeaturesBarBlock";
import ProcessBlock from "./ProcessBlock";
import ProjectShowcaseBlock from "./ProjectShowcaseBlock";
import OnlineBookingBlock from "./OnlineBookingBlock";
import StickyMobileCtaBlock from "./StickyMobileCtaBlock";
import BlogIndexBlock from "./BlogIndexBlock";
import BlogPostBlock from "./BlogPostBlock";
import LegalContentBlock from "./LegalContentBlock";
import FeatureCardsBlock from "./FeatureCardsBlock";
import DetailSectionBlock from "./DetailSectionBlock";
import AmazonBlock from "./AmazonBlock";
import DataTableBlock from "./DataTableBlock";
import { hasBlockRendererForType, isSkippableBlockType, normalizeBlockType } from "./block-registry";
import { resolveSiteTheme } from "@/lib/siteTheme";

interface Props {
  block: SiteBlock;
  websiteId: string;
  /** Site-level theme — values here are used as fallbacks when the block
   *  doesn't define its own accent_color / background_color etc. */
  theme?: Record<string, string>;
  /** Tenant ID — injected into blocks that need it (e.g. online_booking) */
  tenantId?: string;
  /** Company contact fallback values */
  companyContact?: { phone?: string | null; email?: string | null };
  site?: SiteData;
  page?: SitePage;
  showFallback?: boolean;
}

type BlockRenderContext = {
  content: Record<string, unknown>;
  site?: SiteData;
  page?: SitePage;
};

/** Build the "serving X and the surrounding area" phrase from the tenant's real location. */
function buildFallbackCityText(
  company?: { city?: string | null; service_area?: string | null; county?: string | null } | null,
): string {
  const titleCase = (value: string) =>
    value.replace(/\b[A-Z]{2,}\b/g, (word) => word.charAt(0) + word.slice(1).toLowerCase());
  const primary = (company?.city || company?.service_area || company?.county || "").trim();
  if (!primary) return "the local area";
  return `${titleCase(primary)} and the surrounding area`;
}

function buildLocalPlumbingFallback(
  blockType: string,
  pageSlug: string | undefined,
  phone: string | undefined,
  email: string | undefined,
  cityText: string,
  includeSampleTestimonials: boolean,
): Record<string, unknown> | null {

  switch (blockType) {
    case "hero":
    case "hero_split":
      if (pageSlug?.replace(/^\/+/, "") === "contact") {
        return {
          eyebrow: "Contact",
          title: "Get in touch about your enquiry",
          subtitle: "A focused contact page with phone, email, opening hours and enquiry form placement.",
          primaryCtaLabel: "Send an enquiry",
          primaryCtaHref: "#contact",
          secondaryCtaLabel: "Call now",
          secondaryCtaHref: phone ? `tel:${phone.replace(/\s+/g, "")}` : "#contact",
          background_color: "#1a3a6b",
          heading_color: "#ffffff",
          subheading_color: "rgba(255,255,255,0.8)",
          primary_button_bg_color: "#00a8a8",
          primary_button_text_color: "#ffffff",
          secondary_button_bg_color: "transparent",
          secondary_button_text_color: "#ffffff",
          secondary_button_border_color: "rgba(255,255,255,0.35)",
        };
      }
      return {
        title: "Reliable Local Home Services",
        subtitle: `Honest, fast and fully insured professionals serving ${cityText}. Free quotes, 12-month guarantee.`,
        primaryCtaLabel: phone ? `Call Now: ${phone}` : "Call Now",
        primaryCtaHref: phone ? `tel:${phone.replace(/\s+/g, "")}` : "#contact",
        secondaryCtaLabel: "Request a Quote",
        secondaryCtaHref: "#contact",
        background_image_url: "https://images.unsplash.com/photo-1585771724684-38269d6639fd?w=1400&h=700&fit=crop&auto=format",
        overlay_color: "15,31,61",
        overlay_opacity: 0.75,
        heading_color: "#ffffff",
        subheading_color: "rgba(255,255,255,0.8)",
        primary_button_bg_color: "#00a8a8",
        primary_button_text_color: "#ffffff",
        primary_button_border_color: "rgba(26, 58, 107, 0.12)",
        secondary_button_bg_color: "#ffffff",
        secondary_button_text_color: "#1a3a6b",
        secondary_button_border_color: "rgba(26, 58, 107, 0.12)",
        border_radius: "10px",
        cta_font_size: "18px",
        cta_line_height: "28px",
        primary_button_padding: "14px 24px",
        secondary_button_padding: "14px 24px",
        heading_font_size: "48px",
        heading_line_height: "60px",
      };
    case "features_bar":
      return {
        heading: "",
        section_bg: "#f0f4f9",
        card_bg: "#f0f4f9",
        heading_color: "#1a3a6b",
        text_color: "#1a3a6b",
        accent_color: "#00a8a8",
        border_color: "rgba(26, 58, 107, 0.12)",
        features: [
          { title: "Fully Insured", icon: "✓" },
          { title: "Local Engineers", icon: "✓" },
          { title: "2-Hour Emergency", icon: "✓" },
          { title: "Free Quotes", icon: "✓" },
        ],
      };
    case "services":
    case "services_grid":
      return {
        heading: "Services We Cover",
        label: "What We Do",
        subheading: "From emergency call-outs to planned installations, delivered by trusted local professionals.",
        section_bg: "#ffffff",
        card_bg: "#ffffff",
        heading_color: "#1a3a6b",
        body_color: "#5a6a7e",
        border_color: "rgba(26, 58, 107, 0.12)",
        accent_color: "#00a8a8",
        services: [
          { title: "Emergency Call-Outs", description: "Urgent faults and breakdowns resolved quickly.", href: "/services" },
          { title: "Repairs & Servicing", description: "Fast diagnostics, repairs and routine servicing.", href: "/services" },
          { title: "Installations & Upgrades", description: "New installations, replacements and upgrades.", href: "/services" },
        ],
      };
    case "service_rates":
      return {
        eyebrow: "Rates",
        title: "Typical Service Rates",
        subtitle: "Clear starting prices for common jobs.",
        variation: "cards",
        note: "Final quote depends on access, complexity and parts required.",
        rates: [],
      };
    case "process":
    case "how_it_works":
    case "steps":
      return {
        label: "How It Works",
        heading: "Our Simple 4-Step Process",
        section_bg: "#ffffff",
        heading_color: "#1a3a6b",
        body_color: "#5a6a7e",
        border_color: "rgba(26, 58, 107, 0.12)",
        accent_color: "#00a8a8",
        steps: [
          { title: "Call or Book Online", description: "Tell us what you need and choose your preferred contact method." },
          { title: "Rapid Assessment", description: "We assess the issue and provide clear, upfront guidance." },
          { title: "Expert Work", description: "Qualified engineers complete the work safely and efficiently." },
          { title: "Aftercare", description: "We confirm everything is working and share aftercare advice." },
        ],
      };
    case "testimonials":
    case "reviews":
      return {
        label: "Reviews",
        heading: "What Our Customers Say",
        section_bg: "#f0f4f9",
        card_bg: "#ffffff",
        heading_color: "#1a3a6b",
        body_color: "#5a6a7e",
        border_color: "rgba(26, 58, 107, 0.12)",
        star_color: "#f59e0b",
        // Sample reviews are demo-only — never fabricate testimonials on a live site.
        ...(includeSampleTestimonials
          ? {
              testimonials: [
                { author_name: "Sarah M.", location: "Reading", rating: 5, body: "Fast response, tidy work and very fair pricing." },
                { author_name: "James T.", location: "Caversham", rating: 5, body: "Excellent communication and the issue was fixed first visit." },
                { author_name: "Priya L.", location: "Tilehurst", rating: 5, body: "Professional team, great advice and no hidden costs." },
              ],
            }
          : {}),
      };
    case "trust_badges":
    case "accreditations":
      return {
        heading: "",
        section_bg: "#f0f4f9",
        card_bg: "#f0f4f9",
        text_color: "#1a3a6b",
        border_color: "rgba(26, 58, 107, 0.12)",
        badges: [
          { name: "Fully Insured" },
          { name: "Local Engineers" },
          { name: "Fast Response" },
          { name: "Free Quotes" },
        ],
      };
    case "cta":
    case "cta_band":
      return {
        heading: "Need Help Today?",
        subheading: "Call now for fast local support or request a free quote online.",
        cta_text: phone ? `Call Now: ${phone}` : "Call Now",
        cta_url: phone ? `tel:${phone.replace(/\s+/g, "")}` : "#contact",
        secondaryCtaLabel: "Request a Quote",
        secondary_cta_url: "#contact",
        background_color: "#1a3a6b",
        text_color: "#ffffff",
        primary_color: "#00a8a8",
        primary_text_color: "#ffffff",
        border_color: "rgba(255,255,255,0.3)",
      };
    case "contact":
    case "contact_form":
      return {
        heading: "Request a Quote",
        subheading: "Tell us a few details and we will get back to you quickly.",
        email,
        phone,
      };
    default:
      return null;
  }
}

type BlockRendererFn = (context: BlockRenderContext) => ReactElement | null;

function render(
  Component: ComponentType<{ content: Record<string, unknown> }>,
  context: BlockRenderContext,
): ReactElement | null {
  const BlockComponent = Component as ComponentType<{ content: Record<string, unknown> }>;
  return <BlockComponent content={context.content} />;
}

function renderGallery(context: BlockRenderContext): ReactElement | null {
  const existingImages = Array.isArray(context.content.images)
    ? (context.content.images as Array<Record<string, unknown>>)
    : [];

  const siteGallery = (context.site?.gallery || []).map((item) => ({
    url: item.image_url,
    alt: item.alt_text || undefined,
    caption: item.caption || undefined,
  }));

  const content = existingImages.length > 0
    ? context.content
    : { ...context.content, images: siteGallery };

  return <GalleryBlock content={content} />;
}

function renderTestimonials(context: BlockRenderContext): ReactElement | null {
  const manualTestimonials = Array.isArray(context.content.testimonials)
    ? context.content.testimonials
    : Array.isArray(context.content.reviews)
      ? context.content.reviews
      : [];
  const approvedTestimonials = (context.site?.testimonials || []).map((testimonial) => ({
    ...testimonial,
    location: testimonial.location || undefined,
    rating: testimonial.rating ?? undefined,
  }));
  const reviewUrl = context.site?.review_config?.google_review_url;
  const content = approvedTestimonials.length > 0
    ? {
        ...context.content,
        testimonials: approvedTestimonials,
        reviews: undefined,
        google_review_url: reviewUrl || context.content.google_review_url,
        review_source: context.site?.review_config?.source,
      }
    : { ...context.content, testimonials: manualTestimonials };
  return <TestimonialsBlock content={content} />;
}

function renderProjectShowcase(context: BlockRenderContext): ReactElement | null {
  const existingProjects = Array.isArray(context.content.projects)
    ? (context.content.projects as Array<Record<string, unknown>>)
    : [];
  const siteProjects = (context.site?.gallery || []).map((item, index) => ({
    title: item.caption || `Project ${index + 1}`,
    image_url: item.image_url,
    location: item.category || undefined,
    description: item.alt_text && item.alt_text !== item.caption ? item.alt_text : undefined,
  }));
  const content = existingProjects.length > 0
    ? context.content
    : { ...context.content, projects: siteProjects, layout: context.content.layout || "card-grid" };
  return <ProjectShowcaseBlock content={content} />;
}

function renderBlogIndex(context: BlockRenderContext): ReactElement | null {
  return <BlogIndexBlock content={context.content} site={context.site} />;
}

function renderBlogPost(context: BlockRenderContext): ReactElement | null {
  return <BlogPostBlock content={context.content} site={context.site} page={context.page} />;
}

function renderLegalContent(context: BlockRenderContext): ReactElement | null {
  return <LegalContentBlock content={context.content} />;
}

function renderFeatureCards(context: BlockRenderContext): ReactElement | null {
  return <FeatureCardsBlock content={context.content} />;
}

function renderDetailSection(context: BlockRenderContext): ReactElement | null {
  return <DetailSectionBlock content={context.content} />;
}

const blockRegistry: Record<string, BlockRendererFn> = {
  hero: (context) => render(HeroBlock, context),
  hero_split: (context) => render(HeroBlock, context),
  text: (context) => render(TextBlock, context),
  rich_text: (context) => render(TextBlock, context),
  text_section: (context) => render(TextBlock, context),
  image: (context) => render(ImageBlock, context),
  cta: (context) => render(CtaBlock, context),
  cta_band: (context) => render(CtaBlock, context),
  services: (context) => <ServicesBlock content={context.content} pages={context.site?.pages} />,
  services_grid: (context) => <ServicesBlock content={context.content} pages={context.site?.pages} />,
  service_rates: (context) => render(ServiceRatesBlock, context),
  service_detail: renderDetailSection,
  detail_section: renderDetailSection,
  contact_form: (context) => render(ContactFormBlock, context),
  contact: (context) => render(ContactFormBlock, context),
  testimonials: renderTestimonials,
  reviews: renderTestimonials,
  gallery: renderGallery,
  accreditations: (context) => render(AccreditationsBlock, context),
  trust_badges: (context) => render(AccreditationsBlock, context),
  spacer: (context) => render(SpacerBlock, context),
  why_choose_us: (context) => render(WhyChooseUsBlock, context),
  faq: (context) => render(FaqBlock, context),
  areas: (context) => render(AreasBlock, context),
  areas_grid: (context) => render(AreasBlock, context),
  area_detail_hero: renderDetailSection,
  brands: (context) => render(BrandsBlock, context),
  partners: (context) => render(BrandsBlock, context),
  features_bar: (context) => render(FeaturesBarBlock, context),
  feature_cards: renderFeatureCards,
  process: (context) => render(ProcessBlock, context),
  steps: (context) => render(ProcessBlock, context),
  how_it_works: (context) => render(ProcessBlock, context),
  project_showcase: renderProjectShowcase,
  case_study: renderProjectShowcase,
  projects: renderProjectShowcase,
  online_booking: (context) => render(OnlineBookingBlock, context),
  booking: (context) => render(OnlineBookingBlock, context),
  sticky_mobile_cta: (context) => render(StickyMobileCtaBlock, context),
  blog_index: renderBlogIndex,
  blog_post: renderBlogPost,
  legal_content: renderLegalContent,
  amazon: (context) => render(AmazonBlock, context),
  amazon_products: (context) => render(AmazonBlock, context),
  amazon_affiliates: (context) => render(AmazonBlock, context),
  data_table: (context) => render(DataTableBlock, context),
};

function UnsupportedBlock({ blockType, showFallback }: { blockType: string; showFallback?: boolean }) {
  if (!showFallback) return null;

  return (
    <section style={{ padding: "32px 24px" }}>
      <div style={{ maxWidth: 960, margin: "0 auto", border: "1px solid #e5e7eb", borderRadius: 12, padding: "20px 24px", background: "#fffaf3", color: "#92400e" }}>
        <strong>Unsupported block type:</strong> {blockType}
      </div>
    </section>
  );
}

// Site-wide shape/spacing tokens, only injected when the tenant has set them.
const SHAPE_TOKEN_KEYS = ["card_radius", "image_radius", "button_radius", "padding_y"] as const;

function readShapeTokens(theme: Record<string, unknown>): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const key of SHAPE_TOKEN_KEYS) {
    const value = theme[key];
    if (typeof value === "string" && value.trim()) tokens[key] = value.trim();
  }
  return tokens;
}

// Theme keys the tenant has deliberately set, listed in theme.__theme_overrides,
// win over template-seeded block content. Maps a theme key to the block keys it drives.
const THEME_OVERRIDE_LIST_KEY = "__theme_overrides";

const THEME_OVERRIDE_TARGETS: Record<string, string[]> = {
  accent_color: ["accent_color", "primary_button_bg_color", "primary_button_bg", "button_bg", "eyebrow_color", "trust_icon_color", "icon_color"],
  primary_color: ["primary_color", "secondary_button_text_color", "secondary_button_text", "chip_text_color"],
  primary_text_color: ["primary_text_color", "primary_button_text_color", "primary_button_text", "button_text_color"],
  background_color: ["background_color", "section_bg"],
  muted_background: ["muted_background_color", "card_bg", "card_background_color", "form_background", "frame_bg"],
  border_color: ["border_color", "card_border", "card_border_color", "section_border_color"],
  text_color: ["text_color", "textColor", "body_color"],
  muted_text_color: ["muted_text_color", "subheading_color"],
  heading_color: ["heading_color"],
  heading_font_family: ["heading_font_family", "global_heading_font_family"],
  body_font_family: ["body_font_family", "global_body_font_family"],
  button_font_family: ["button_font_family", "global_button_font_family"],
  card_radius: ["card_radius"],
  image_radius: ["image_radius"],
  button_radius: ["button_radius"],
  padding_y: ["padding_y"],
};

const HERO_THEME_OVERRIDE_TARGETS: Record<string, string[]> = {
  hero_background_color: ["background_color", "backgroundColor", "section_bg", "overlay_color"],
  hero_background_image_url: ["background_image_url", "backgroundImageUrl"],
  hero_heading_color: ["heading_color"],
  hero_subheading_color: ["subheading_color", "text_color", "textColor"],
};

function buildThemeOverrides(theme: Record<string, unknown>): Record<string, string> {
  const listed = theme[THEME_OVERRIDE_LIST_KEY];
  if (!Array.isArray(listed)) return {};

  const overrides: Record<string, string> = {};
  for (const entry of listed) {
    const themeKey = String(entry);
    const targets = THEME_OVERRIDE_TARGETS[themeKey];
    const value = theme[themeKey];
    if (!targets || typeof value !== "string" || !value.trim()) continue;
    for (const target of targets) overrides[target] = value.trim();
  }
  return overrides;
}

function buildHeroThemeOverrides(theme: Record<string, unknown>): Record<string, string> {
  const listed = theme[THEME_OVERRIDE_LIST_KEY];
  if (!Array.isArray(listed)) return {};

  const overrides: Record<string, string> = {};
  for (const entry of listed) {
    const themeKey = String(entry);
    const targets = HERO_THEME_OVERRIDE_TARGETS[themeKey];
    const value = theme[themeKey];
    if (!targets || typeof value !== "string" || !value.trim()) continue;
    for (const target of targets) overrides[target] = value.trim();
  }
  return overrides;
}

// Colours set directly on a block beat the site-theme override.
const BLOCK_STYLE_OVERRIDE_KEY = "__block_style_overrides";

function buildBlockOverrides(content: Record<string, unknown>): Record<string, string> {
  const listed = content[BLOCK_STYLE_OVERRIDE_KEY];
  if (!Array.isArray(listed)) return {};

  const overrides: Record<string, string> = {};
  for (const entry of listed) {
    const key = String(entry);
    const value = content[key];
    if (typeof value === "string" && value.trim()) overrides[key] = value.trim();
  }
  return overrides;
}

// "default" on a styling key means "inherit the site theme", so it must not be
// passed through as a literal CSS value.
const STYLE_KEY_PATTERN = /(_color|_bg|_background|_radius|_border)$|^padding_[xy]$|^background$|^backgroundColor$/;
const INHERIT_VALUES = new Set(["", "default", "inherit"]);

function stripInheritedStyles(content: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(content)) {
    if (
      typeof value === "string"
      && STYLE_KEY_PATTERN.test(key)
      && INHERIT_VALUES.has(value.trim().toLowerCase())
    ) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export default function BlockRenderer({ block, websiteId, theme, tenantId, companyContact, site, page, showFallback }: Props) {
  if (isSkippableBlockType(block.block_type)) {
    return null;
  }

  const normalizedType = normalizeBlockType(block.block_type);
  if ((normalizedType === "online_booking" || normalizedType === "booking") && site?.booking?.is_enabled === false) {
    return null;
  }
  const normalizedTheme = resolveSiteTheme(theme, site?.website?.template_slug);
  const themeObj = (theme && typeof theme === "object") ? theme as Record<string, unknown> : {};
  const globalHeadingFont = typeof themeObj.heading_font_family === "string" ? themeObj.heading_font_family : undefined;
  const globalBodyFont = typeof themeObj.body_font_family === "string" ? themeObj.body_font_family : undefined;
  const globalButtonFont = typeof themeObj.button_font_family === "string" ? themeObj.button_font_family : undefined;
  const base = {
    accent_color: normalizedTheme.accentColor,
    primary_color: normalizedTheme.primaryColor,
    primary_text_color: normalizedTheme.primaryTextColor,
    background_color: normalizedTheme.backgroundColor,
    muted_background_color: normalizedTheme.mutedBackgroundColor,
    border_color: normalizedTheme.borderColor,
    text_color: normalizedTheme.textColor,
    muted_text_color: normalizedTheme.mutedTextColor,
    global_heading_font_family: globalHeadingFont,
    global_body_font_family: globalBodyFont,
    global_button_font_family: globalButtonFont,
    template_slug: site?.website?.template_slug || undefined,
    ...readShapeTokens(themeObj),
  };
  const companyBase = {
    phone: companyContact?.phone ?? undefined,
    email: companyContact?.email ?? undefined,
  };  const rawContent = stripInheritedStyles((block.content as Record<string, unknown>) || {});
  const templateSlug = String(site?.website?.template_slug || "").toLowerCase();

  const fallbackContent =
    templateSlug === "local-plumbing-pro"
      ? buildLocalPlumbingFallback(
          normalizedType,
          page?.slug,
          companyContact?.phone ?? undefined,
          companyContact?.email ?? undefined,
          buildFallbackCityText(site?.company),
          showFallback === true,
        )
      : null;

  const content = {
    ...base,
    ...(fallbackContent || {}),
    ...rawContent,
    ...companyBase,
    ...(tenantId ? { tenant_id: tenantId } : {}),
    ...(websiteId ? { website_id: websiteId } : {}),
    ...(normalizedType === "online_booking" || normalizedType === "booking"
      ? { booking_services: site?.service_catalogue || [] }
      : {}),
    ...(templateSlug === "local-plumbing-pro" && normalizedType === "features_bar"
      ? {
          heading: typeof rawContent.heading === "string" ? rawContent.heading : "",
          subheading: typeof rawContent.subheading === "string" ? rawContent.subheading : "",
          label: typeof rawContent.label === "string" ? rawContent.label : "",
          layout_variant:
            typeof rawContent.layout_variant === "string"
              ? rawContent.layout_variant
              : (typeof rawContent.layout === "string" ? rawContent.layout : "local-strip"),
          section_bg: typeof rawContent.section_bg === "string" ? rawContent.section_bg : "#eef3f8",
          card_bg: typeof rawContent.card_bg === "string" ? rawContent.card_bg : "#eef3f8",
          heading_color: typeof rawContent.heading_color === "string" ? rawContent.heading_color : "#1a3a6b",
          text_color: typeof rawContent.text_color === "string" ? rawContent.text_color : "#1a3a6b",
          accent_color: typeof rawContent.accent_color === "string" ? rawContent.accent_color : "#00a8a8",
          border_color: typeof rawContent.border_color === "string" ? rawContent.border_color : "rgba(26, 58, 107, 0.14)",
          features:
            Array.isArray(rawContent.features) && rawContent.features.length > 0
              ? rawContent.features
              : (Array.isArray(rawContent.items) && rawContent.items.length > 0
                ? rawContent.items
              : [
                  { title: "Fully Insured", icon: "🛡" },
                  { title: "Local Engineers", icon: "📍" },
                  { title: "2-Hour Emergency", icon: "⚡" },
                  { title: "Free Quotes", icon: "✓" },
                  { title: "12-Month Guarantee", icon: "◎" },
                ]),
        }
      : {}),
    ...(normalizedType === "service_rates" && Array.isArray(site?.service_catalogue) && site.service_catalogue.length > 0
      ? {
          rates: site.service_catalogue.map((service) => {
            const defaultPrice = typeof service.default_price === "number"
              ? `From £${service.default_price.toFixed(0)}`
              : "Price on request";
            const durationMinutes = typeof service.booking_duration_minutes === "number" && service.booking_duration_minutes > 0
              ? `${service.booking_duration_minutes} min`
              : undefined;

            return {
              service: service.name,
              price: service.website_service_price_text || defaultPrice,
              description: service.website_service_description || undefined,
              duration: durationMinutes,
              badge: service.website_service_badge || undefined,
              cta_text: service.online_booking_enabled ? (service.website_service_cta_text || "Book now") : (service.website_service_cta_text || undefined),
              cta_url: service.online_booking_enabled ? `/booking?serviceId=${encodeURIComponent(service.id)}` : undefined,
            };
          }),
        }
      : {}),
    ...buildThemeOverrides(themeObj),
    ...(normalizedType === "hero" ? buildHeroThemeOverrides(themeObj) : {}),
    ...buildBlockOverrides(rawContent),
  };
  const renderer = blockRegistry[normalizedType];

  if (!renderer) {
    return <UnsupportedBlock blockType={block.block_type} showFallback={showFallback} />;
  }

  return renderer({ content, site, page });
}
