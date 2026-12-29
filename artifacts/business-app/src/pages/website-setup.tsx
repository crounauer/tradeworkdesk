/**
 * Website setup / overview page.
 * Shows if the tenant has a website, lets them create one, and shows quick stats.
 * Entry point for the website builder section.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import { UpgradePrompt } from "@/components/upgrade-prompt";
import { WebsiteThemeCard } from "@/components/website-theme-card";
import { useToast } from "@/hooks/use-toast";
import {
  Globe, Layout, FileText, Image, MessageSquare, Settings,
  ExternalLink, ChevronRight, Loader2, Eye, Zap, Trash2, CheckCircle2,
  CalendarCheck, Star, ShieldPlus, MailOpen, PhoneCall, Palette,
  Bot, ArrowRight, MonitorSmartphone, MapPin, Search, Sparkles,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

async function apiFetch(url: string, opts?: RequestInit) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `HTTP ${res.status}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

interface Website {
  id: string;
  site_name: string;
  tagline: string | null;
  logo_url: string | null;
  preview_url: string | null;
  status: "draft" | "published";
  published_at: string | null;
  theme: Record<string, string>;
  template_id: string | null;
  domains: Array<{ id: string; domain: string; is_active: boolean; is_platform_subdomain: boolean; ssl_status: string; verification_status: string }>;
}

interface WebsitePage {
  id: string;
  status: "draft" | "published" | string;
}

const DOMAIN_EMAIL_PARTNER_URL = (import.meta.env.VITE_DOMAIN_EMAIL_PARTNER_URL as string | undefined) || "";
const DOMAIN_EMAIL_PARTNER_LABEL = (import.meta.env.VITE_DOMAIN_EMAIL_PARTNER_LABEL as string | undefined) || "our trusted partner";

function trackDomainEmailClick(eventName: "buy_domain_email_click" | "already_have_domain_click", source: "website_setup") {
  const payload = {
    event: eventName,
    source,
    ts: Date.now(),
  };

  try {
    const dataLayer = (window as typeof window & { dataLayer?: Array<Record<string, unknown>> }).dataLayer;
    if (Array.isArray(dataLayer)) {
      dataLayer.push(payload);
    }
    window.dispatchEvent(new CustomEvent("twd:analytics", { detail: payload }));
  } catch {
    // Best-effort only; never block user interaction.
  }
}

export default function WebsiteSetup() {
  const { hasFeature, isLoading: featuresLoading } = usePlanFeatures();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showPublishOptions, setShowPublishOptions] = useState(false);

  const { data: website, isLoading: websiteLoading } = useQuery<Website | null>({
    queryKey: ["/api/website"],
    queryFn: () => apiFetch("/api/website").catch((e) => {
      if (e.message.includes("404") || e.message.includes("No website")) return null;
      throw e;
    }),
    enabled: !featuresLoading && hasFeature("website_builder"),
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: pages = [] } = useQuery<WebsitePage[]>({
    queryKey: ["/api/website/pages"],
    queryFn: () => apiFetch("/api/website/pages"),
    enabled: !!website && !featuresLoading && hasFeature("website_builder"),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  const buildMutation = useMutation({
    mutationFn: async () => {
      await apiFetch("/api/website", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content_mode: "demo" }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/website"] });
      toast({ title: "Your website is ready!", description: "Review each page and publish when you're happy." });
    },
    onError: (e: Error) => {
      qc.invalidateQueries({ queryKey: ["/api/website"] });
      toast({ title: "Error", description: e.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiFetch("/api/website", { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/website"] });
      qc.invalidateQueries({ queryKey: ["/api/website/pages"] });
      setShowDeleteConfirm(false);
      toast({ title: "Website deleted", description: "Your website and all its pages have been permanently deleted." });
    },
    onError: (e: Error) => {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    },
  });

  const publishMutation = useMutation({
    mutationFn: async ({ publishAllPages }: { publishAllPages: boolean }) => {
      let newlyPublished = 0;

      if (publishAllPages) {
        const draftPages = pages.filter((page) => page.status === "draft");
        for (const page of draftPages) {
          await apiFetch(`/api/website/pages/${page.id}/publish`, { method: "POST" });
          newlyPublished += 1;
        }
      }

      await apiFetch("/api/website/publish", { method: "POST" });
      return { publishAllPages, newlyPublished };
    },
    onSuccess: ({ publishAllPages, newlyPublished }) => {
      setShowPublishOptions(false);
      qc.invalidateQueries({ queryKey: ["/api/website"] });
      qc.invalidateQueries({ queryKey: ["/api/website/pages"] });
      const hasCustomDomain = website?.domains.some((d) => !d.is_platform_subdomain && d.is_active);
      const platformSubdomain = website?.domains.find((d) => d.is_platform_subdomain);
      toast({
        title: "Site is live",
        description: publishAllPages
          ? `Published ${newlyPublished} page${newlyPublished === 1 ? "" : "s"} and made the site live.`
          : hasCustomDomain
          ? "Your website is now live with currently published pages."
          : platformSubdomain
          ? `Your site is live at ${platformSubdomain.domain} with currently published pages.`
          : "Your site is live with currently published pages. Connect a custom domain to make it findable.",
      });
    },
    onError: (e: Error) => {
      toast({ title: "Publish failed", description: e.message, variant: "destructive" });
    },
  });

  if (featuresLoading || websiteLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!hasFeature("website_builder")) {
    return (
      <div className="p-6">
        <UpgradePrompt
          feature="website_builder"
          title="Website Builder"
          description="Build a professional website for your business with the TradeSite website builder. Custom domains, blog, photo gallery, contact forms and more."
        />
      </div>
    );
  }

  if (!website) {
    const busy = buildMutation.isPending;
    const includedPages = ["Home", "Services", "How It Works", "Projects", "Reviews", "Areas We Cover", "Contact"];

    return (
      <div className="p-4 sm:p-6 lg:p-8">
        <div className="overflow-hidden rounded-2xl bg-[#102b2b] text-white shadow-sm">
          <div className="grid lg:grid-cols-[1.05fr_.95fr]">
            <div className="flex flex-col justify-between p-6 sm:p-8 lg:p-10">
              <div>
                <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#b9ebd5]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Ready to build in seconds
                </div>
                <h1 className="max-w-xl text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                  Turn your business into a website customers trust.
                </h1>
                <p className="mt-5 max-w-lg text-base leading-7 text-white/70">
                  We create a complete trade website from your company details, services and coverage. Review it, make it yours, then publish.
                </p>
              </div>

              <div className="mt-9 grid gap-4 border-t border-white/15 pt-6 sm:grid-cols-3">
                <div>
                  <p className="text-2xl font-bold">7</p>
                  <p className="text-xs text-white/60">ready-to-edit pages</p>
                </div>
                <div>
                  <p className="text-2xl font-bold">1 click</p>
                  <p className="text-xs text-white/60">to create your first draft</p>
                </div>
                <div>
                  <p className="text-2xl font-bold">£0</p>
                  <p className="text-xs text-white/60">to get a free web address</p>
                </div>
              </div>
            </div>

            <div className="relative min-h-[360px] overflow-hidden bg-[#b9ebd5] p-6 sm:p-8 lg:p-10">
              <div className="absolute -right-20 -top-16 h-56 w-56 rounded-full bg-[#006b57]/20 blur-2xl" />
              <div className="relative mx-auto max-w-[470px] rounded-xl border border-[#102b2b]/15 bg-white shadow-[0_24px_60px_rgba(16,43,43,.25)]">
                <div className="flex items-center gap-1.5 border-b border-slate-200 px-4 py-3">
                  <span className="h-2.5 w-2.5 rounded-full bg-red-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
                  <div className="ml-3 h-5 flex-1 rounded bg-slate-100" />
                </div>
                <div className="overflow-hidden">
                  <div className="flex items-center justify-between px-5 py-4">
                    <div className="flex items-center gap-2 text-[#102b2b]">
                      <div className="grid h-7 w-7 place-items-center rounded-md bg-[#006b57] text-white">
                        <Globe className="h-4 w-4" />
                      </div>
                      <span className="text-xs font-bold">Your Business</span>
                    </div>
                    <div className="h-7 w-24 rounded-full bg-[#006b57]" />
                  </div>
                  <div className="relative bg-[#102b2b] px-6 py-9 text-white">
                    <div className="absolute right-0 top-0 h-full w-1/3 bg-[linear-gradient(135deg,transparent,rgba(185,235,213,.22))]" />
                    <p className="relative max-w-[300px] text-2xl font-bold leading-tight">
                      Reliable heating expertise, when you need it.
                    </p>
                    <p className="relative mt-3 max-w-[280px] text-xs leading-5 text-white/65">
                      Services, qualifications and customer reviews—ready for local search.
                    </p>
                    <div className="relative mt-5 flex gap-2">
                      <div className="h-8 w-24 rounded-md bg-white" />
                      <div className="h-8 w-20 rounded-md border border-white/30" />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3 bg-[#f5f7f4] p-5">
                    {[["Services", Layout], ["Local areas", MapPin], ["Reviews", Star]].map(([label, Icon]) => {
                      const PreviewIcon = Icon as typeof Layout;
                      return (
                        <div key={String(label)} className="rounded-lg bg-white p-3 text-[#102b2b] shadow-sm">
                          <PreviewIcon className="h-4 w-4 text-[#006b57]" />
                          <p className="mt-3 text-[11px] font-semibold">{String(label)}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="relative mx-auto mt-5 flex max-w-[430px] items-center justify-center gap-2 text-xs font-medium text-[#102b2b]">
                <MonitorSmartphone className="h-4 w-4" />
                Looks sharp on phones, tablets and desktops
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-8 py-8 lg:grid-cols-[1fr_340px] lg:items-start">
          <div>
            <h2 className="text-xl font-bold text-foreground">Your first draft includes</h2>
            <p className="mt-1 text-sm text-muted-foreground">A complete structure, pre-filled from your business details. Change every word, image and page later.</p>
            <div className="mt-5 grid gap-x-8 gap-y-0 border-t border-border sm:grid-cols-2">
              {includedPages.map((page, index) => (
                <div key={page} className="flex items-center gap-4 border-b border-border py-3.5">
                  <span className="w-5 text-xs font-semibold text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
                  <span className="flex-1 text-sm font-medium">{page}</span>
                  <CheckCircle2 className="h-4 w-4 text-[#006b57]" />
                </div>
              ))}
            </div>
          </div>

          <div className="border-l-4 border-[#006b57] bg-[#eef8f4] p-6">
            <h2 className="text-lg font-bold text-[#102b2b]">Ready when you are</h2>
            <p className="mt-2 text-sm leading-6 text-[#475b59]">
              Nothing goes live until you approve it. Build the draft, review your pages, then publish.
            </p>
            <div className="my-5 space-y-3 text-sm text-[#102b2b]">
              <div className="flex items-center gap-3"><MailOpen className="h-4 w-4 text-[#006b57]" /> Contact enquiries</div>
              <div className="flex items-center gap-3"><Search className="h-4 w-4 text-[#006b57]" /> Search-ready pages</div>
              <div className="flex items-center gap-3"><Globe className="h-4 w-4 text-[#006b57]" /> Free platform address</div>
            </div>
            <Button
              size="lg"
              className="h-12 w-full justify-between bg-[#006b57] text-white hover:bg-[#005444]"
              onClick={() => buildMutation.mutate()}
              disabled={busy}
            >
              <span className="flex items-center">
                {buildMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Zap className="mr-2 h-4 w-4" />}
                {buildMutation.isPending ? "Building your website…" : "Build My Website"}
              </span>
              <ArrowRight className="h-4 w-4" />
            </Button>
            <p className="mt-3 text-center text-xs text-[#475b59]">Usually ready in less than a minute.</p>
          </div>
        </div>
      </div>
    );
  }

  // Website exists — show overview
  const platformDomain = website.domains.find((d) => d.is_platform_subdomain);
  const platformDomainReady = platformDomain?.ssl_status === "active";
  const activeCustomDomain = website.domains.find((d) => !d.is_platform_subdomain && (d.verification_status === "verified" || d.is_active));
  const pendingDomains = website.domains.filter((d) => !d.is_platform_subdomain && d.verification_status !== "verified" && !d.is_active);
  const hasPartnerLink = DOMAIN_EMAIL_PARTNER_URL.trim().length > 0;
  const publishedPagesCount = pages.filter((page) => page.status === "published").length;
  const draftPagesCount = pages.filter((page) => page.status === "draft").length;
  const totalPagesCount = publishedPagesCount + draftPagesCount;
  const hasDraftPages = draftPagesCount > 0;
  const liveUrl = activeCustomDomain?.domain
    ? `https://${activeCustomDomain.domain}?twd_edit=1`
    : platformDomain?.domain && platformDomainReady
    ? `https://${platformDomain.domain}?twd_edit=1`
    : website.preview_url
      ? `${website.preview_url}${website.preview_url.includes("?") ? "&" : "?"}twd_edit=1`
      : "/website/preview";

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold">{website.site_name}</h1>
          <p className="text-muted-foreground text-sm mt-0.5">{website.tagline || "Your trade website"}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/website/preview">
              <Eye className="w-4 h-4 mr-1" /> Preview
            </Link>
          </Button>
          {website.status === "draft" && (
            <Button
              size="sm"
              onClick={() => setShowPublishOptions(true)}
              disabled={publishMutation.isPending}
            >
              {publishMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Eye className="w-4 h-4 mr-1" />}
              Go Live
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={() => setShowDeleteConfirm(true)}
          >
            <Trash2 className="w-4 h-4 mr-1" /> Delete
          </Button>
        </div>
      </div>

      {/* Status */}
      <div className="flex items-center gap-2 flex-wrap">
        <Badge variant={website.status === "published" ? "default" : "secondary"}>
          {website.status === "published" ? "Published" : "Draft"}
        </Badge>
        <Badge variant="outline">
          Pages published: {publishedPagesCount}/{totalPagesCount}
        </Badge>
        {liveUrl && (
          <a
            href={liveUrl}
            target={liveUrl.startsWith("http") ? "_blank" : undefined}
            rel={liveUrl.startsWith("http") ? "noopener noreferrer" : undefined}
            className="inline-flex items-center gap-1 text-sm text-primary underline font-mono"
          >
            {liveUrl.startsWith("http") ? liveUrl.replace("https://", "") : "Preview draft site"}
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        )}
        {pendingDomains.length > 0 && (
          <Badge variant="outline" className="text-amber-600 border-amber-300">
            {pendingDomains.length} custom domain{pendingDomains.length > 1 ? "s" : ""} pending
          </Badge>
        )}
      </div>

      {hasDraftPages && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div>
            {website.status === "published"
              ? `Site is live, but ${draftPagesCount} page${draftPagesCount === 1 ? " is" : "s are"} still draft.`
              : `${draftPagesCount} page${draftPagesCount === 1 ? " is" : "s are"} still draft and not live yet.`}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => publishMutation.mutate({ publishAllPages: true })}
            disabled={publishMutation.isPending}
          >
            {publishMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
            Publish remaining pages
          </Button>
        </div>
      )}

      {website.status === "published" && platformDomain && !platformDomainReady && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Your site is published, but its secure address is still being prepared. Use Preview until
          {" "}<strong>{platformDomain.domain}</strong> is ready. This check refreshes automatically.
        </div>
      )}

      {/* Draft warning — no custom domain yet, show the free subdomain */}
      {website.status === "published" && !activeCustomDomain && platformDomain && platformDomainReady && (
        <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <Globe className="w-4 h-4 mt-0.5 shrink-0 text-blue-600" />
          <div>
            Your site is live at{" "}
            <a href={liveUrl || "/website/preview"} target={liveUrl?.startsWith("http") ? "_blank" : undefined} rel={liveUrl?.startsWith("http") ? "noopener noreferrer" : undefined} className="font-mono underline">{liveUrl?.startsWith("http") ? platformDomain.domain : "Preview draft site"}</a>.
            {" "}Want your own address?{" "}
            <Link href="/website/domain" className="underline hover:text-blue-900">Connect a custom domain</Link>.
          </div>
        </div>
      )}

      {!activeCustomDomain && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Domain + Business Email</CardTitle>
            <p className="text-sm text-muted-foreground">
              Buy your domain and professional email through {DOMAIN_EMAIL_PARTNER_LABEL}, then connect the domain to your website.
            </p>
          </CardHeader>
          <CardContent className="pt-0 space-y-2">
            <div className="flex flex-wrap gap-2">
              {hasPartnerLink ? (
                <Button asChild size="sm">
                  <a
                    href={DOMAIN_EMAIL_PARTNER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackDomainEmailClick("buy_domain_email_click", "website_setup")}
                  >
                    Buy domain + email
                  </a>
                </Button>
              ) : null}
              <Button variant="outline" size="sm" asChild>
                <Link href="/website/domain" onClick={() => trackDomainEmailClick("already_have_domain_click", "website_setup")}>I already have a domain</Link>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              TradeWorkDesk supports website setup and publishing. Domain registration, mailbox billing, and mailbox support are handled by the provider.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Quick access cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <QuickCard href="/website/pages" icon={<Layout className="w-5 h-5" />} title="Pages" description="Edit your website pages and content" />
        <QuickCard href="/website/blog" icon={<FileText className="w-5 h-5" />} title="Blog" description="Write and publish blog posts" />
        <QuickCard href="/website/gallery" icon={<Image className="w-5 h-5" />} title="Gallery" description="Manage gallery images and import from jobs" />
        <QuickCard href="/website/analytics" icon={<MessageSquare className="w-5 h-5" />} title="Analytics" description="Track leads, forms and conversion trends" />
        <QuickCard href="/website/domain" icon={<Globe className="w-5 h-5" />} title="Domain" description="Connect your domain and email setup" />
        <QuickCard href="/website" icon={<Palette className="w-5 h-5" />} title="Website Style" description="Choose colours, fonts and layout styling" />
        <QuickCard href="/website/settings" icon={<Settings className="w-5 h-5" />} title="Settings" description="Branding, SEO and analytics" />
        <QuickCard href="/website/llms" icon={<Bot className="w-5 h-5" />} title="AI Website File" description="Edit the llms.txt content for AI recommendations" />
      </div>

      <WebsiteThemeCard />

      <div>
        <h2 className="text-base font-semibold mb-3">Blocks</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <QuickCard href="/booking" icon={<CalendarCheck className="w-5 h-5" />} title="Online Booking" description="Set up appointment booking" />
          <QuickCard href="/review-requests" icon={<Star className="w-5 h-5" />} title="Review Requests" description="Request and manage reviews" />
          <QuickCard href="/maintenance" icon={<ShieldPlus className="w-5 h-5" />} title="Maintenance Plans" description="Manage plan tiers and subscriptions" />
          <QuickCard href="/campaigns" icon={<MailOpen className="w-5 h-5" />} title="Email Campaigns" description="Create and send email campaigns" />
          <QuickCard href="/missed-call" icon={<PhoneCall className="w-5 h-5" />} title="Missed Call Text-Back" description="Configure automatic missed-call replies" />
          <QuickCard href="/website/indexnow" icon={<Globe className="w-5 h-5" />} title="IndexNow" description="Submit pages to search engines" />
        </div>
      </div>



      {/* Delete confirmation */}
      <AlertDialog open={showDeleteConfirm} onOpenChange={(o) => !deleteMutation.isPending && setShowDeleteConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete website?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete <strong>{website.site_name}</strong> including all pages,
              content blocks, blog posts, and connected domains. This cannot be undone.
              <br />
              <strong>Media library note:</strong> deleting a website does not delete your media library images.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Deleting…</> : "Delete Website"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Go live confirmation */}
      <AlertDialog open={showPublishOptions} onOpenChange={(o) => !publishMutation.isPending && setShowPublishOptions(o)}>
        <AlertDialogContent className="sm:max-w-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Choose how to go live</AlertDialogTitle>
            <AlertDialogDescription>
              The site can go live with only currently published pages, or you can publish all draft pages first.
              You currently have {draftPagesCount} draft page{draftPagesCount === 1 ? "" : "s"}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="pt-2">
            <AlertDialogCancel disabled={publishMutation.isPending}>Cancel</AlertDialogCancel>
            {publishedPagesCount > 0 && (
              <Button
                variant="outline"
                onClick={() => publishMutation.mutate({ publishAllPages: false })}
                disabled={publishMutation.isPending}
              >
                {publishMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                Go live with current pages
              </Button>
            )}
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                publishMutation.mutate({ publishAllPages: true });
              }}
              disabled={publishMutation.isPending}
            >
              {publishMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Publish all pages and go live
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function QuickCard({ href, icon, title, description }: { href: string; icon: React.ReactNode; title: string; description: string }) {
  return (
    <Link href={href}>
      <Card className="cursor-pointer hover:shadow-md transition-shadow">
        <CardContent className="p-5 flex items-center gap-4">
          <div className="p-2 bg-primary/10 rounded-lg text-primary">{icon}</div>
          <div className="flex-1 min-w-0">
            <div className="font-medium">{title}</div>
            <div className="text-sm text-muted-foreground truncate">{description}</div>
          </div>
          <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />
        </CardContent>
      </Card>
    </Link>
  );
}
