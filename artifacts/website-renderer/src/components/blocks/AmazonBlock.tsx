"use client";

import React from "react";

interface AmazonProduct {
  asin?: string;
  title: string;
  price?: string;
  price_text?: string;
  rating?: number;
  rating_text?: string;
  reviews?: number;
  reviews_text?: string;
  imageUrl?: string;
  image_url?: string;
  affiliateId?: string;
  affiliate_id?: string;
  affiliate_url?: string;
  badge_text?: string;
}

interface AmazonBlockContent {
  products?: AmazonProduct[];
  title?: string;
  heading?: string;
  description?: string;
  subheading?: string;
  showDisclosure?: boolean;
  disclosureText?: string;
  disclosure_text?: string;
  button_text?: string;
  layout?: "grid" | "carousel";
  layout_variant?: string;
  columns?: number;
  affiliate_id?: string;
  open_in_new_tab?: boolean;
  template_slug?: string;
  section_bg?: string;
  card_bg?: string;
  heading_color?: string;
  description_color?: string;
  text_color?: string;
  muted_text_color?: string;
  accent_color?: string;
  border_color?: string;
  button_bg?: string;
  button_text_color?: string;
  padding_y?: string;
  padding_x?: string;
  max_width?: string;
  background_color?: string;
  muted_background_color?: string;
  primary_color?: string;
  primary_text_color?: string;
  card_radius?: string;
  heading_font_family?: string;
  body_font_family?: string;
  global_heading_font_family?: string;
  global_body_font_family?: string;
}

export default function AmazonBlock({ content }: { content: AmazonBlockContent }) {
  const {
    products = [],
    title,
    heading,
    description,
    subheading,
    showDisclosure = true,
    disclosureText = "As an Amazon Associate, we earn from qualifying purchases.",
    layout = "grid",
    layout_variant,
    columns = 3,
    affiliate_id,
    disclosure_text,
    button_text,
    open_in_new_tab,
    section_bg,
    card_bg,
    heading_color,
    description_color,
    text_color,
    muted_text_color,
    accent_color,
    border_color,
    button_bg,
    button_text_color,
    padding_y,
    padding_x,
    max_width,
  } = content;

  const resolvedTitle = title || heading;
  const resolvedDescription = description || subheading;
  const resolvedDisclosureText = disclosure_text || disclosureText;
  const resolvedButtonText = button_text || "View on Amazon";
  const normalizedVariant = String(layout_variant || layout || "product-grid").toLowerCase();
  const openLinksInNewTab = open_in_new_tab !== false;
  const sectionBg = section_bg || content.background_color || content.muted_background_color || "#f8fafc";
  const cardBg = card_bg || "#ffffff";
  const headingColor = heading_color || content.text_color || "#0f172a";
  const bodyColor = text_color || content.text_color || "#1f2937";
  const mutedColor = description_color || muted_text_color || content.muted_text_color || "#64748b";
  const badgeBg = border_color || content.border_color || "#e2e8f0";
  const accentColor = accent_color || content.accent_color || "#f59e0b";
  const sectionPaddingY = padding_y || "72px";
  const sectionPaddingX = padding_x || "24px";
  const containerMaxWidth = max_width || "1200px";
  const ctaBackground = button_bg || content.primary_color || accentColor;
  const ctaTextColor = button_text_color || content.primary_text_color || "#ffffff";
  const headingFont = String(content.heading_font_family || content.global_heading_font_family || "inherit");
  const bodyFont = String(content.body_font_family || content.global_body_font_family || "inherit");
  const cardRadius = String(content.card_radius || "8px");

  const normalizedProducts = products.map((product) => {
    const ratingSource = product.rating ?? Number.parseFloat(String(product.rating_text || ""));
    const reviewsSource = product.reviews ?? Number.parseInt(String(product.reviews_text || ""), 10);

    return {
      title: String(product.title || ""),
      asin: product.asin ? String(product.asin) : "",
      price: product.price || product.price_text,
      rating: Number.isFinite(ratingSource) ? Number(ratingSource) : undefined,
      reviews: Number.isFinite(reviewsSource) ? Number(reviewsSource) : undefined,
      imageUrl: product.imageUrl || product.image_url,
      affiliateId: product.affiliateId || product.affiliate_id,
      affiliateUrl: product.affiliate_url,
      badgeText: product.badge_text,
    };
  });

  if (!normalizedProducts || normalizedProducts.length === 0) {
    return (
      <section style={{ padding: `${sectionPaddingY} ${sectionPaddingX}`, backgroundColor: sectionBg }}>
        <div className="mx-auto" style={{ maxWidth: containerMaxWidth }}>
          <div className="text-center" style={{ color: mutedColor }}>
            <p>No Amazon products configured for this block.</p>
          </div>
        </div>
      </section>
    );
  }

  const buildAmazonLink = (asin: string, customAffiliateId?: string) => {
    const id = customAffiliateId || affiliate_id || "tradeworkdesk-20";
    return `https://amazon.com/dp/${asin}?tag=${id}`;
  };

  const productGridColumns = Math.min(4, Math.max(1, Number(columns) || 3));
  const isCompact = normalizedVariant === "compact-list";
  const isSpotlight = normalizedVariant === "feature-spotlight";
  const isHorizontal = normalizedVariant === "horizontal-scroll" || normalizedVariant === "carousel";

  return (
    <section style={{ padding: `${sectionPaddingY} ${sectionPaddingX}`, backgroundColor: sectionBg, fontFamily: bodyFont }}>
      <div className="mx-auto" style={{ maxWidth: containerMaxWidth, margin: "0 auto" }}>
        {resolvedTitle && (
          <div style={{ marginBottom: 30 }}>
            <h2 style={{ margin: "0 0 8px", color: headingColor, fontFamily: headingFont, fontSize: "clamp(1.75rem, 3vw, 2.25rem)", fontWeight: 800 }}>{resolvedTitle}</h2>
            {resolvedDescription && <p style={{ margin: 0, color: mutedColor, fontSize: "1.05rem" }}>{resolvedDescription}</p>}
          </div>
        )}

        <style>{`
          .amazon-products { display: grid; grid-template-columns: repeat(1, minmax(0, 1fr)); gap: 24px; }
          .amazon-products[data-horizontal="true"] { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(260px, 1fr); overflow-x: auto; padding-bottom: 10px; }
          .amazon-product { min-width: 0; }
          @media (min-width: 640px) { .amazon-products { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
          @media (min-width: 960px) {
            .amazon-products { grid-template-columns: repeat(${productGridColumns}, minmax(0, 1fr)); }
            .amazon-products[data-compact="true"] { grid-template-columns: 1fr; }
            .amazon-products[data-spotlight="true"] { grid-template-columns: minmax(300px, 1.25fr) minmax(240px, .75fr); }
          }
          @media (max-width: 639px) { .amazon-product[data-spotlight="true"]:not(:first-child) { display: none; } }
        `}</style>
        <div
          className="amazon-products"
          data-horizontal={String(isHorizontal)}
          data-compact={String(isCompact)}
          data-spotlight={String(isSpotlight)}
        >
          {normalizedProducts.map((product, index) => (
            <div
              key={product.asin || product.affiliateUrl || `${product.title}-${index}`}
              className="amazon-product"
              data-spotlight={String(isSpotlight)}
              style={{
                backgroundColor: cardBg,
                border: `1px solid ${border_color || content.border_color || "rgba(15, 23, 42, 0.12)"}`,
                borderRadius: cardRadius,
                overflow: "hidden",
                boxShadow: "0 8px 24px rgba(15, 23, 42, 0.08)",
                display: isCompact ? "grid" : undefined,
                gridTemplateColumns: isCompact ? "180px minmax(0, 1fr)" : undefined,
              }}
            >
              {/* Product Image */}
              {product.imageUrl && (
                <div style={{ backgroundColor: sectionBg, aspectRatio: isCompact ? "1 / 1" : "4 / 3", overflow: "hidden" }}>
                  <img
                    src={product.imageUrl}
                    alt={product.title}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                </div>
              )}

              {/* Product Info */}
              <div style={{ padding: 18 }}>
                {product.badgeText && (
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      borderRadius: 999,
                      padding: "4px 9px",
                      fontSize: 12,
                      fontWeight: 700,
                      marginBottom: 8,
                      backgroundColor: badgeBg,
                      color: accentColor,
                    }}
                  >
                    {product.badgeText}
                  </div>
                )}
                <h3 style={{ margin: "0 0 10px", color: headingColor, fontFamily: headingFont, fontWeight: 700, fontSize: "1.05rem", lineHeight: 1.35 }}>
                  {product.title}
                </h3>

                {/* Rating */}
                {product.rating !== undefined && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                    <div className="flex items-center">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <span
                          key={i}
                          className="text-sm"
                          style={{ color: i < Math.round(product.rating!) ? accentColor : badgeBg }}
                        >
                          ★
                        </span>
                      ))}
                    </div>
                    {product.reviews !== undefined && (
                      <span style={{ color: mutedColor, fontSize: 13 }}>
                        ({product.reviews})
                      </span>
                    )}
                  </div>
                )}

                {/* Price */}
                {product.price && (
                  <p style={{ margin: "0 0 16px", color: bodyColor, fontWeight: 700, fontSize: "1.05rem" }}>
                    {product.price}
                  </p>
                )}

                {/* Amazon Link */}
                <a
                  href={product.affiliateUrl || buildAmazonLink(product.asin, product.affiliateId)}
                  target={openLinksInNewTab ? "_blank" : undefined}
                  rel={openLinksInNewTab ? "noopener noreferrer" : undefined}
                  style={{
                    display: "block",
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "10px 14px",
                    borderRadius: 8,
                    textAlign: "center",
                    textDecoration: "none",
                    fontWeight: 700,
                    backgroundColor: ctaBackground,
                    color: ctaTextColor,
                  }}
                >
                  {resolvedButtonText}
                </a>
              </div>
            </div>
          ))}
        </div>

        {/* Amazon Affiliate Disclosure */}
        {showDisclosure && (
          <div className="mt-8 pt-6 border-t" style={{ borderColor: border_color || content.border_color || "rgba(15, 23, 42, 0.12)" }}>
            <p className="text-sm text-center" style={{ color: mutedColor }}>
              {resolvedDisclosureText}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
