import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface PublishedPageLink {
  label: string;
  href: string;
}

export function PublishedHtmlLinkField({ pages, pagesStatus, onInsert }: {
  pages: PublishedPageLink[];
  pagesStatus: "loading" | "error" | "ready";
  onInsert: (link: string) => void;
}) {
  const [href, setHref] = useState("");
  const [label, setLabel] = useState("");
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return (
    <div className="space-y-2 rounded-md border p-2">
      <p className="text-xs text-muted-foreground">Insert a link to a published page</p>
      <select aria-label="Published page for text link" value={href} onChange={(event) => setHref(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
        <option value="">Select a page</option>
        {pagesStatus === "ready" && pages.map((page) => <option key={page.href} value={page.href}>{page.label} ({page.href})</option>)}
      </select>
      {pagesStatus === "loading" && <p className="text-xs text-muted-foreground">Loading published pages…</p>}
      {pagesStatus === "error" && <p className="text-xs text-destructive">Unable to load published pages. Refresh to try again.</p>}
      <Input aria-label="Text for page link" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Link text" />
      <Button type="button" size="sm" variant="outline" disabled={!href || !label.trim() || pagesStatus !== "ready" || !pages.some((page) => page.href === href)} onClick={() => {
        onInsert(`<a href="${escape(href)}">${escape(label.trim())}</a>`);
        setHref("");
        setLabel("");
      }}>Insert link at end</Button>
    </div>
  );
}

export function isCustomLink(value: string, domains: string[] = []): boolean {
  if (/^(tel:|mailto:|#)\S+$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:")
      && !domains.some((domain) => url.hostname.toLowerCase().replace(/^www\./, "") === domain.toLowerCase().replace(/^www\./, ""));
  } catch {
    return false;
  }
}

export function PublishedPageLinkField({
  value, onChange, pages, pagesStatus, domains, domainsStatus, className,
}: {
  value: string;
  onChange: (value: string) => void;
  pages: PublishedPageLink[];
  pagesStatus: "loading" | "error" | "ready";
  domains: string[];
  domainsStatus: "loading" | "error" | "ready";
  className?: string;
}) {
  const [editingCustom, setEditingCustom] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  useEffect(() => { setDraft(value); setError(""); }, [value]);

  const custom = editingCustom || isCustomLink(value, domains);
  let path = "";
  if (value && !custom) {
    try {
      const url = new URL(value, "https://internal.invalid/");
      const sameDomain = url.hostname === "internal.invalid" || domains.some((domain) =>
        url.hostname.toLowerCase().replace(/^www\./, "") === domain.toLowerCase().replace(/^www\./, ""),
      );
      if (sameDomain && ["http:", "https:"].includes(url.protocol)) path = url.pathname.replace(/\/+$/, "") || "/";
    } catch {
      path = "";
    }
  }
  const pageExists = Boolean(value) && pages.some((page) => page.href === path);
  const selection = custom ? "__custom" : pageExists ? (value === path ? value : "__current") : value ? "__unavailable" : "";
  return (
    <div className={className ? `${className} min-w-0 space-y-1` : "min-w-0 space-y-1"}>
      <select
        aria-label="Link destination"
        value={selection}
        onChange={(event) => {
          const next = event.target.value;
          setError("");
          if (next === "__custom") {
            setEditingCustom(true);
            setDraft(isCustomLink(value, domains) ? value : "");
          } else {
            setEditingCustom(false);
            onChange(next);
          }
        }}
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
      >
        <option value="">No link</option>
        {value && !pageExists && !custom && <option value="__unavailable" disabled>Current link unavailable</option>}
        {selection === "__current" && <option value="__current" disabled>Current link: {value}</option>}
        {pagesStatus === "ready" && pages.map((page) => <option key={page.href} value={page.href}>{page.label} ({page.href})</option>)}
        <option value="__custom">External, phone, email or anchor</option>
      </select>
      {pagesStatus === "loading" && <p className="text-xs text-muted-foreground">Loading published pages…</p>}
      {pagesStatus === "error" && <p className="text-xs text-destructive">Unable to load published pages. Refresh to try again.</p>}
      {value && !pageExists && !custom && pagesStatus === "ready" && (
        <p className="text-xs text-destructive">Current link {value} is not a published page. Select a replacement or remove it.</p>
      )}
      {custom && (
        <div className="space-y-1">
          <div className="flex gap-1">
            <Input aria-label="External, phone, email or anchor link" value={draft} onChange={(event) => { setDraft(event.target.value); setError(""); }} placeholder="https://, tel:, mailto: or #anchor" />
            <Button type="button" size="sm" variant="outline" onClick={() => {
              const next = draft.trim();
              if (/^https?:/i.test(next) && domainsStatus !== "ready") {
                setError("Unable to verify the website's domains. Refresh and try again.");
                return;
              }
              if (!isCustomLink(next, domains)) {
                setError("Enter a valid external URL, phone, email or anchor link.");
                return;
              }
              onChange(next);
            }}>Apply</Button>
          </div>
          {draft !== value && <p className="text-xs text-muted-foreground">Apply the link before saving.</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}
