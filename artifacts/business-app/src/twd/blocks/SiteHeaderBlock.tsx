import type { NavItem } from '../types';

export type SiteHeaderBlockProps = {
  logoText: string;
  navItems: NavItem[];
  phone?: string;
  ctaLabel?: string;
  ctaHref?: string;
  layout?: 'default' | 'traditional';
  headerStyle?: 'light' | 'classic-dark';
  tone?: 'default' | 'navy';
  ctaStyle?: 'default' | 'amber-solid' | 'outline-light';
  variant?: 'default' | 'figma';
  scheduleText?: string;
  locationText?: string;
  theme?: {
    nav_background?: string;
    nav_text?: string;
    accent_color?: string;
    primary_color?: string;
    primary_text_color?: string;
    heading_font_family?: string;
  };
};

export function SiteHeaderBlock({
  logoText,
  navItems,
  phone,
  ctaLabel,
  ctaHref = '#contact',
  layout = 'default',
  headerStyle = 'light',
  tone = 'default',
  ctaStyle = 'default',
  variant = 'default',
  scheduleText,
  locationText,
  theme,
}: SiteHeaderBlockProps) {
  const isClassicDark = headerStyle === 'classic-dark' || tone === 'navy';
  const isTraditional = layout === 'traditional';
  const navBackground = theme?.nav_background || (isClassicDark ? '#020617' : '#ffffff');
  const navText = theme?.nav_text || (isClassicDark ? '#ffffff' : '#0f172a');
  const accentColor = theme?.accent_color || '#f59e0b';
  const primaryColor = theme?.primary_color || '#0f172a';
  const primaryTextColor = theme?.primary_text_color || '#ffffff';
  const headingFont = theme?.heading_font_family || 'inherit';
  const headerClassName = isClassicDark
    ? 'border-b border-slate-800 bg-slate-950 text-white'
    : 'border-b border-slate-200 bg-white';
  const logoClassName = isClassicDark
    ? 'text-xl font-bold tracking-tight text-white'
    : 'text-xl font-bold tracking-tight text-slate-950';
  const navClassName = isClassicDark
    ? 'flex flex-wrap items-center gap-x-6 gap-y-3 text-sm font-medium text-slate-200'
    : 'flex flex-wrap items-center gap-x-6 gap-y-3 text-sm font-medium text-slate-700';
  const navHoverClassName = isClassicDark ? 'hover:text-amber-300' : 'hover:text-slate-950';
  const phoneClassName = isClassicDark ? 'text-sm font-semibold text-amber-300' : 'text-sm font-semibold text-slate-700';
  const ctaClassName = ctaStyle === 'outline-light'
    ? 'rounded-sm border border-white/50 px-4 py-2 text-sm font-bold text-white'
    : isClassicDark || ctaStyle === 'amber-solid' || ctaStyle === 'default'
      ? 'rounded-sm bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950'
      : 'rounded-md bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950';

  if (variant === 'figma') {
    return (
      <header style={{ borderBottom: `1px solid ${navText}22`, background: navBackground, color: navText }}>
        <div style={{ borderBottom: `1px solid ${navText}1f`, background: `${navBackground}f2`, color: navText }}>
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-2 text-xs font-medium lg:px-8">
            <div className="flex items-center gap-4" style={{ color: navText, opacity: 0.82 }}>
              {scheduleText ? <span>{scheduleText}</span> : null}
              {locationText ? <span>{locationText}</span> : null}
            </div>
            {phone ? (
              <a href={'tel:' + phone.replace(/\s+/g, '')} className="font-bold" style={{ color: accentColor }}>
                {phone}
              </a>
            ) : null}
          </div>
        </div>

        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <a href="/" className="text-2xl font-extrabold tracking-tight" style={{ color: navText, fontFamily: headingFont }}>
            {logoText}
          </a>

          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-semibold" style={{ color: navText, opacity: 0.86 }}>
            {navItems.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
          </nav>

          {ctaLabel ? (
            <a
              href={ctaHref}
              className="rounded-[10px] px-4 py-2 text-[14px] font-bold leading-5 hover:brightness-95"
              style={{ background: accentColor, color: primaryTextColor }}
            >
              {ctaLabel}
            </a>
          ) : null}
        </div>
      </header>
    );
  }

  if (isTraditional) {
    return (
      <header className={headerClassName} style={{ background: navBackground, color: navText }}>
        <div className="mx-auto max-w-7xl px-6 py-4 lg:px-8">
          <div className="flex flex-col gap-4 lg:gap-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <a href="/" className={logoClassName} style={{ color: navText, fontFamily: headingFont }}>
                {logoText}
              </a>

              <div className="flex flex-wrap items-center gap-4">
                {phone ? (
                  <a href={'tel:' + phone} className={phoneClassName} style={{ color: accentColor }}>
                    {phone}
                  </a>
                ) : null}

                {ctaLabel ? (
                  <a href={ctaHref} className={ctaClassName} style={{ background: accentColor, color: primaryTextColor }}>
                    {ctaLabel}
                  </a>
                ) : null}
              </div>
            </div>

            <nav className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-slate-200 pt-3 text-sm font-medium" style={{ color: navText }}>
              {navItems.map((item) => (
                <a key={item.href} href={item.href} className={navHoverClassName}>
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className={headerClassName} style={{ background: navBackground, color: navText }}>
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <div className="flex items-center justify-between gap-6">
          <a href="/" className={logoClassName} style={{ color: navText, fontFamily: headingFont }}>
            {logoText}
          </a>

          {phone ? (
            <a href={'tel:' + phone} className={`${phoneClassName} lg:hidden`} style={{ color: accentColor }}>
              {phone}
            </a>
          ) : null}
        </div>

        <nav className={navClassName} style={{ color: navText }}>
          {navItems.map((item) => (
            <a key={item.href} href={item.href} className={navHoverClassName}>
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-4">
          {phone ? (
            <a href={'tel:' + phone} className={`${phoneClassName} hidden lg:inline`} style={{ color: accentColor }}>
              {phone}
            </a>
          ) : null}

          {ctaLabel ? (
            <a href={ctaHref} className={ctaClassName} style={{ background: accentColor, color: primaryTextColor }}>
              {ctaLabel}
            </a>
          ) : null}
        </div>
      </div>
    </header>
  );
}
