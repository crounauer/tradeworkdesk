import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AsyncSaveButton } from "@/components/ui/async-save-button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { usePlanFeatures } from "@/hooks/use-plan-features";
import { UpgradePrompt } from "@/components/upgrade-prompt";
import { Link } from "wouter";
import {
  Plus,
  Send,
  Calendar,
  Sparkles,
  Image as ImageIcon,
  ExternalLink,
  Trash2,
  Clock,
  XCircle,
  CheckCircle,
  Loader2,
  Share2,
  RefreshCw,
  ArrowRight,
  Pencil,
  Upload,
} from "lucide-react";

const PLATFORMS = [
  { value: "x", label: "X (Twitter)", color: "bg-black text-white" },
  { value: "facebook", label: "Facebook", color: "bg-blue-600 text-white" },
  { value: "instagram", label: "Instagram", color: "bg-gradient-to-r from-purple-500 to-pink-500 text-white" },
  { value: "google_business", label: "Google Business", color: "bg-red-500 text-white" },
];

const GBP_FORMATTER = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

const STATUS_CONFIG: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline"; icon: typeof CheckCircle }> = {
  draft: { label: "Draft", variant: "secondary", icon: Clock },
  scheduled: { label: "Scheduled", variant: "default", icon: Calendar },
  posted: { label: "Posted", variant: "default", icon: CheckCircle },
  failed: { label: "Failed", variant: "destructive", icon: XCircle },
  dismissed: { label: "Dismissed", variant: "outline", icon: XCircle },
};

const POST_TYPE_OPTIONS = [
  { value: "business", label: "Business Post" },
  { value: "website_promotion", label: "Website Promotion Post" },
] as const;

const SOCIAL_ACCOUNT_CREDENTIAL_FIELDS: Record<string, { key: string; label: string; placeholder?: string }[]> = {
  x: [
    { key: "appKey", label: "Consumer Key", placeholder: "consumer_key (API Key)" },
    { key: "appSecret", label: "Consumer Secret", placeholder: "secret_key (API Key Secret)" },
    { key: "accessToken", label: "Access Token (OAuth 1.0a)", placeholder: "Access Token (user token)" },
    { key: "accessSecret", label: "Access Token Secret (OAuth 1.0a)", placeholder: "Access Token Secret" },
  ],
  facebook: [{ key: "accessToken", label: "Page Access Token" }],
  instagram: [{ key: "accessToken", label: "Page Access Token" }],
  google_business: [
    { key: "clientId", label: "OAuth Client ID" },
    { key: "clientSecret", label: "OAuth Client Secret" },
    { key: "refreshToken", label: "OAuth Refresh Token" },
  ],
};

const SOCIAL_ACCOUNT_EXPLAINERS: Record<string, {
  title: string;
  intro: string;
  checklist: string[];
  steps: string[];
  fieldMapping: { field: string; value: string }[];
  docsUrl: string;
  quickLinks: { label: string; url: string }[];
}> = {
  x: {
    title: "X (Twitter) setup",
    intro: "Follow these steps to connect one X account so TradeWorkDesk can publish posts for you.",
    checklist: [
      "You can sign in to the X account you want to post from.",
      "You can access developer.x.com with that same account.",
      "You have somewhere safe to temporarily paste keys during setup.",
    ],
    steps: [
      "Open X Developer Portal, then go to Projects & Apps and open your app.",
      "If you do not have an app yet, create one and complete its basic setup.",
      "Open Keys and tokens and copy API Key and API Key Secret.",
      "In User authentication settings, enable OAuth 1.0a and set permission to Read and write.",
      "Generate Access Token and Access Token Secret under Authentication Tokens.",
      "Copy each value exactly, then paste them into the matching fields in this form.",
    ],
    fieldMapping: [
      { field: "Profile Name", value: "Your X handle, for example @tradeworkdesk" },
      { field: "App Key", value: "X API Key / Consumer Key" },
      { field: "App Secret", value: "X API Key Secret / Consumer Secret" },
      { field: "Access Token", value: "OAuth Access Token" },
      { field: "Access Secret", value: "OAuth Access Token Secret" },
    ],
    docsUrl: "https://developer.x.com/en/docs/twitter-api/getting-started/getting-access-to-the-twitter-api",
    quickLinks: [
      { label: "X Developer Portal", url: "https://developer.x.com/en/portal/dashboard" },
      { label: "X API Access Guide", url: "https://developer.x.com/en/docs/twitter-api/getting-started/getting-access-to-the-twitter-api" },
    ],
  },
  facebook: {
    title: "Facebook setup",
    intro: "Use Meta Developer tools to get a Page Access Token and Page ID for the page you want to publish to.",
    checklist: [
      "You are an admin of the Facebook page you want to connect.",
      "You can log in to Meta for Developers with the same account.",
      "You are ready to create a Meta app and choose the correct use case during setup.",
    ],
    steps: [
      "Open Meta for Developers and click Create app if you do not already have one.",
      "On the Use cases step, choose Authenticate and request data from users with Facebook Login, then continue.",
      "Complete the remaining Create app steps until Meta opens your app dashboard like the screen you are on now.",
      "On this dashboard, click Customize the Authenticate and request data from users with Facebook Login use case.",
      "If Meta asks for basic setup details, complete only the minimum required fields and save. You do not need to finish business verification before testing your own page.",
      "You do not need to look for a separate Pages API product on this screen.",
      "If you land on the Permissions and features page showing items like email and public_profile, do not start adding those permissions for this setup.",
      "Those are Facebook user profile permissions, and they are not the main thing you need for posting to your own page from TradeWorkDesk.",
      "Leave this permissions list as it is, then use the top menu to open Tools -> Graph API Explorer instead.",
      "From the top menu, open Tools -> Graph API Explorer.",
      "On the Graph API Explorer screen, make sure your app is selected in the Meta App dropdown on the right.",
      "In the User or Page dropdown, choose User Token if it is not already selected.",
      "If the access token box is empty, first use Add a Permission to add pages_show_list, pages_read_engagement, and pages_manage_posts.",
      "Then click Generate Access Token and complete the Facebook permission popup using the same Facebook account that manages your page.",
      "After the popup closes, confirm a user token now appears in the Access Token box.",
      "If Generate Access Token does nothing, allow popups for developers.facebook.com and click it again.",
      "If Meta shows permission/role errors, make sure your Facebook user is added under App roles (at least Developer) and is an admin of the target page.",
      "If only public_profile appears, add pages_show_list, pages_read_engagement, and pages_manage_posts again, then regenerate the user token.",
      "Keep User Token selected for now, then check that pages_show_list, pages_read_engagement, and pages_manage_posts appear in the Permissions list.",
      "If one of those permissions is missing, use Add a Permission to add it before continuing.",
      "In the request path box at the top, replace the current value with me/accounts.",
      "Leave the method as GET, then click Submit.",
      "This response should list the Facebook pages you manage. Find the correct page in the response.",
      "Copy id (Page ID) and access_token (Page Access Token) for your target page.",
      "Copy the page name shown in the same response so you can paste that into Page Name.",
      "Optional: open Access Token Debugger and extend token lifetime once basic posting works.",
      "You can ignore App Review and Publish for now if you are only testing with a page you already manage yourself.",
      "Paste Page ID, Page Name, and Page Access Token into this form.",
    ],
    fieldMapping: [
      { field: "Profile Name", value: "Friendly label, for example TradeWorkDesk Facebook" },
      { field: "Page ID", value: "The id returned for your page in me/accounts" },
      { field: "Page Name", value: "Exact page title shown on Facebook" },
      { field: "Page Access Token", value: "The page access_token from me/accounts" },
    ],
    docsUrl: "https://developers.facebook.com/docs/pages-api",
    quickLinks: [
      { label: "Meta for Developers", url: "https://developers.facebook.com/" },
      { label: "Graph API Explorer", url: "https://developers.facebook.com/tools/explorer/" },
      { label: "Access Token Debugger", url: "https://developers.facebook.com/tools/debug/accesstoken/" },
      { label: "Pages API Docs", url: "https://developers.facebook.com/docs/pages-api" },
    ],
  },
  instagram: {
    title: "Instagram setup",
    intro: "Instagram posting works through Meta Graph API and requires an Instagram Business or Creator account.",
    checklist: [
      "Your Instagram account is Business or Creator (not Personal).",
      "That Instagram account is connected to a Facebook page you manage.",
      "You can generate page tokens in Graph API Explorer.",
    ],
    steps: [
      "In Instagram app, switch to Business or Creator account if needed.",
      "In Meta settings, connect Instagram to a Facebook page.",
      "In Graph API Explorer, run me/accounts and copy page id, page name, and page access_token.",
      "Run query /{page-id}?fields=instagram_business_account and copy instagram_business_account.id.",
      "Use the page access token from the linked page in this form.",
      "Paste all values below and save.",
    ],
    fieldMapping: [
      { field: "Profile Name", value: "Friendly label, for example TradeWorkDesk Instagram" },
      { field: "Page ID", value: "Facebook page id linked to Instagram" },
      { field: "Page Name", value: "Facebook page name linked to Instagram" },
      { field: "Instagram Business ID", value: "instagram_business_account.id from Graph API" },
      { field: "Page Access Token", value: "Page access_token from the linked Facebook page" },
    ],
    docsUrl: "https://developers.facebook.com/docs/instagram-api/getting-started",
    quickLinks: [
      { label: "Instagram API Getting Started", url: "https://developers.facebook.com/docs/instagram-api/getting-started" },
      { label: "Meta Graph API Explorer", url: "https://developers.facebook.com/tools/explorer/" },
    ],
  },
  google_business: {
    title: "Google Business setup",
    intro: "Google Business publishing needs OAuth credentials and a refresh token for long-term access.",
    checklist: [
      "You can access Google Cloud Console for the same Google account that manages your profile.",
      "Business Profile APIs are enabled in your Google Cloud project.",
      "You can complete OAuth consent and generate a refresh token.",
    ],
    steps: [
      "Create or open a Google Cloud project.",
      "Enable Business Profile APIs in API Library.",
      "Configure OAuth consent screen and add yourself as a test user if needed.",
      "Create OAuth Client credentials and copy client id and client secret.",
      "Complete OAuth flow to obtain a refresh token.",
      "Call accounts.list and copy the account resource name, for example accounts/123456.",
      "Call locations.list and copy one location resource name, for example locations/789012.",
      "Paste all values into this form and save.",
    ],
    fieldMapping: [
      { field: "Profile Name", value: "Friendly label, for example TradeWorkDesk Google Business" },
      { field: "Account Name", value: "accounts/123456 style resource name" },
      { field: "Business Name", value: "Display name for the selected business profile" },
      { field: "Location ID", value: "locations/789012 style resource name" },
      { field: "OAuth Client ID", value: "Client ID from Google Cloud Console" },
      { field: "OAuth Client Secret", value: "Client secret from Google Cloud Console" },
      { field: "OAuth Refresh Token", value: "Refresh token from OAuth flow" },
    ],
    docsUrl: "https://developers.google.com/my-business/content/get-started",
    quickLinks: [
      { label: "Google Business Profile API Docs", url: "https://developers.google.com/my-business/content/get-started" },
      { label: "Google Cloud Console", url: "https://console.cloud.google.com/" },
      { label: "Google OAuth Playground", url: "https://developers.google.com/oauthplayground/" },
    ],
  },
};

function getPostTypeBadge(postType?: string) {
  if (postType === "website_promotion") {
    return <Badge variant="outline">Website Promotion</Badge>;
  }
  return <Badge variant="secondary">Business</Badge>;
}

type AiHelperCreditSummary = {
  enabled: boolean;
  reason: string | null;
  creditsRemaining?: number | null;
  trialCreditsRemaining?: number | null;
  purchasedCreditsRemaining?: number | null;
  bundleSize?: number | null;
  bundlePrice?: number | null;
  generationCost?: number;
  creditsUsed?: number;
};

type SocialContextResponse = {
  scope: "platform_marketing" | "tenant_business";
  socialChannels: string[];
  postTypes: string[];
  permissions: string[];
  aiHelper?: AiHelperCreditSummary;
  websitePromotion: {
    enabled: boolean;
    disabledMessage: string | null;
  };
};

type SocialSuggestion = {
  id: string;
  entityType: string;
  entityId: string;
  platform: string;
  content: string;
  imageUrl?: string;
  creditsUsed?: number;
  creditValueGbp?: number;
};

type SocialSuggestionCredits = Pick<
  AiHelperCreditSummary,
  "creditsRemaining" | "trialCreditsRemaining" | "purchasedCreditsRemaining" | "bundleSize" | "bundlePrice" | "generationCost"
> & {
  creditsUsed: number;
};

type SocialSuggestionsResponse = {
  suggestions: SocialSuggestion[];
  credits: SocialSuggestionCredits;
};

type WebsitePageOption = {
  id: string;
  title: string | null;
  slug: string;
  status: string;
  pageUrl: string | null;
};

type WebsitePagesResponse = {
  enabled: boolean;
  disabledMessage: string | null;
  pages: WebsitePageOption[];
};

type SocialJobImage = {
  id: string;
  imageUrl: string;
  fileName: string;
  jobId: string | null;
  jobRef: string | null;
  createdAt: string | null;
};

type SocialJobImagesResponse = {
  images: SocialJobImage[];
};

function getPlatformBadge(platform: string) {
  const p = PLATFORMS.find((pl) => pl.value === platform);
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${p?.color || "bg-gray-200"}`}>
      {p?.label || platform}
    </span>
  );
}

function getPlatformLabel(platform: string) {
  const p = PLATFORMS.find((pl) => pl.value === platform);
  return p?.label || platform;
}

function normalizeXContentForLimit(raw: string): string {
  const text = String(raw || "").trim();
  if (text.length <= 280) return text;

  const urlMatch = text.match(/\bhttps?:\/\/\S+$/);
  if (!urlMatch) {
    return `${text.slice(0, 277).trimEnd()}...`;
  }

  const url = urlMatch[0];
  const prefix = text.slice(0, urlMatch.index).trimEnd();
  const separator = prefix ? "\n\n" : "";
  const availablePrefixLength = 280 - url.length - separator.length;

  if (availablePrefixLength <= 0) {
    return url.slice(0, 280);
  }

  if (prefix.length <= availablePrefixLength) {
    return `${prefix}${separator}${url}`.trim();
  }

  const clippedPrefix = availablePrefixLength > 3
    ? `${prefix.slice(0, availablePrefixLength - 3).trimEnd()}...`
    : prefix.slice(0, availablePrefixLength);

  return `${clippedPrefix}${separator}${url}`.trim();
}

function StatusBadge({ status }: { status: string }) {
  const config = STATUS_CONFIG[status];
  if (!config) return <Badge variant="outline">{status}</Badge>;
  const Icon = config.icon;
  return (
    <Badge variant={config.variant} className="gap-1">
      <Icon className="w-3 h-3" />
      {config.label}
    </Badge>
  );
}

function PostImageThumbnail({ imageUrl }: { imageUrl: string }) {
  const [resolvedUrl, setResolvedUrl] = useState(imageUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setResolvedUrl(imageUrl);
    setFailed(false);

    if (!imageUrl || !imageUrl.includes("/storage/v1/object/")) return;

    let cancelled = false;
    (async () => {
      try {
        const result = await apiFetch(`/admin/social/preview-image-url?url=${encodeURIComponent(imageUrl)}`);
        const nextUrl = String(result?.url || "").trim();
        if (!cancelled && nextUrl) {
          setResolvedUrl(nextUrl);
          setFailed(false);
        }
      } catch {
        // Keep original URL when preview resolution fails.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  if (!imageUrl || failed) return null;

  return (
    <div className="w-24 h-24 rounded-md overflow-hidden border bg-muted/20 shrink-0">
      <img
        src={resolvedUrl || imageUrl}
        alt="Post media"
        className="w-full h-full object-cover"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

async function apiFetch(path: string, options?: RequestInit) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}

interface CreatePostDialogProps {
  onCreated: () => void;
  initialSuggestionId?: string;
  initialContent?: string;
  initialPlatform?: string;
  initialScheduled?: boolean;
  initialImageUrl?: string;
  initialLinkUrl?: string;
  initialPostType?: "business" | "website_promotion";
  dialogTitle?: string;
  triggerButton?: React.ReactNode;
}

function CreatePostDialog({
  onCreated,
  initialSuggestionId,
  initialContent,
  initialPlatform,
  initialScheduled,
  initialImageUrl,
  initialLinkUrl,
  initialPostType,
  dialogTitle,
  triggerButton,
}: CreatePostDialogProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<string>>(
    new Set(initialPlatform ? [initialPlatform] : ["facebook"]),
  );
  const [postType, setPostType] = useState<"business" | "website_promotion">(initialPostType || "business");
  const [content, setContent] = useState(initialContent || "");
  const [imageUrl, setImageUrl] = useState(initialImageUrl || "");
  const [linkUrl, setLinkUrl] = useState(initialLinkUrl || "");
  const [websitePageId, setWebsitePageId] = useState("");
  const [utmSource, setUtmSource] = useState("facebook");
  const [utmMedium, setUtmMedium] = useState("social");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [utmContent, setUtmContent] = useState("");
  const [isScheduled, setIsScheduled] = useState(initialScheduled || false);
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [generatingImage, setGeneratingImage] = useState(false);
  const [imagePrompt, setImagePrompt] = useState("");
  const [aiHelperPrompt, setAiHelperPrompt] = useState("");
  const [aiHelperIncludeImage, setAiHelperIncludeImage] = useState(true);
  const [generatingAiHelper, setGeneratingAiHelper] = useState(false);
  const [aiHelperProgress, setAiHelperProgress] = useState(0);
  const [imageProgress, setImageProgress] = useState(0);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [jobImagePickerOpen, setJobImagePickerOpen] = useState(false);
  const [selectedJobImageId, setSelectedJobImageId] = useState("");
  const [previewImageUrl, setPreviewImageUrl] = useState("");
  const [previewFallbackTried, setPreviewFallbackTried] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const imageUploadRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (!generatingAiHelper) {
      setAiHelperProgress(0);
      return;
    }

    setAiHelperProgress(12);
    const id = window.setInterval(() => {
      setAiHelperProgress((current) => {
        if (current >= 90) return current;
        return Math.min(90, current + Math.max(3, Math.round((100 - current) / 8)));
      });
    }, 350);

    return () => window.clearInterval(id);
  }, [generatingAiHelper]);

  useEffect(() => {
    if (!generatingImage) {
      setImageProgress(0);
      return;
    }

    setImageProgress(15);
    const id = window.setInterval(() => {
      setImageProgress((current) => {
        if (current >= 90) return current;
        return Math.min(90, current + Math.max(4, Math.round((100 - current) / 7)));
      });
    }, 300);

    return () => window.clearInterval(id);
  }, [generatingImage]);

  useEffect(() => {
    setPreviewImageUrl(imageUrl);
    setPreviewFallbackTried(false);
    setPreviewFailed(false);

    if (!imageUrl) return;
    if (!imageUrl.includes("/storage/v1/object/")) return;

    let cancelled = false;
    (async () => {
      try {
        const result = await apiFetch(`/admin/social/preview-image-url?url=${encodeURIComponent(imageUrl)}`);
        const resolved = String(result?.url || "").trim();
        if (!cancelled && resolved) {
          setPreviewImageUrl(resolved);
          setPreviewFallbackTried(true);
        }
      } catch {
        // Keep original URL as fallback for non-storage URLs.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const { data: socialContext } = useQuery<SocialContextResponse>({
    queryKey: ["social-context"],
    queryFn: () => apiFetch("/admin/social/context"),
  });

  const { data: websitePagesData } = useQuery<WebsitePagesResponse>({
    queryKey: ["social-website-pages"],
    queryFn: () => apiFetch("/admin/social/website-pages"),
  });

  const { data: socialJobImagesData, isLoading: socialJobImagesLoading } = useQuery<SocialJobImagesResponse>({
    queryKey: ["social-job-images"],
    queryFn: () => apiFetch("/admin/social/job-images"),
    enabled: open && jobImagePickerOpen,
  });

  const websitePages = websitePagesData?.pages || [];
  const socialJobImages = socialJobImagesData?.images || [];
  const selectedPage = websitePages.find((p) => p.id === websitePageId) || null;
  const selectedJobImage = socialJobImages.find((img) => img.id === selectedJobImageId) || null;
  const effectiveLinkPreview = selectedPage?.pageUrl || "";

  const canUseWebsitePromotion = !!websitePagesData?.enabled;
  const websitePromotionMessage = websitePagesData?.disabledMessage || socialContext?.websitePromotion?.disabledMessage;
  const isWebsitePromotion = postType === "website_promotion";

  const selectedPlatformsArray = Array.from(selectedPlatforms);
  const websitePromotionHasExtraLinks =
    isWebsitePromotion && !!selectedPage?.pageUrl && !content.includes(selectedPage.pageUrl);

  const previewDefaultCampaign = (() => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const scopeTag = socialContext?.scope === "platform_marketing" ? "tradeworkdesk" : "tenant";
    return `${postType}-${scopeTag}-${date}`;
  })();

  const previewFinalLinkUrl = (() => {
    if (postType === "business") {
      const cleaned = String(linkUrl || "").trim();
      return cleaned || null;
    }

    if (!selectedPage?.pageUrl) return null;

    try {
      const url = new URL(selectedPage.pageUrl);
      url.searchParams.set("utm_source", String(utmSource || "facebook").trim() || "facebook");
      url.searchParams.set("utm_medium", String(utmMedium || "social").trim() || "social");
      url.searchParams.set("utm_campaign", String(utmCampaign || previewDefaultCampaign).trim() || previewDefaultCampaign);
      if (utmContent?.trim()) {
        url.searchParams.set("utm_content", utmContent.trim());
      } else {
        url.searchParams.delete("utm_content");
      }
      return url.toString();
    } catch {
      return selectedPage.pageUrl;
    }
  })();

  const previewLinkForPlatform = (platform: string): string | null => {
    if (!previewFinalLinkUrl) return null;
    return previewFinalLinkUrl;
  };

  const previewContentForPlatform = (platform: string): string => {
    const base = content?.trim() || "";
    if (postType !== "website_promotion") {
      return platform === "x" ? normalizeXContentForLimit(base) : base;
    }
    if (!previewFinalLinkUrl) {
      return platform === "x" ? normalizeXContentForLimit(base) : base;
    }

    const withLink = (platform === "x" || platform === "instagram")
      ? (base.includes(previewFinalLinkUrl) ? base : `${base}\n\n${previewFinalLinkUrl}`.trim())
      : base;

    if (platform === "x") {
      return normalizeXContentForLimit(withLink);
    }
    return withLink;
  };

  const publishValidationIssues = selectedPlatformsArray.flatMap((platform) => {
    const issues: string[] = [];

    if (platform === "instagram" && !imageUrl) {
      issues.push("Instagram publishing requires an image.");
    }

    return issues;
  });

  const publishDisabledReason = (() => {
    if (!content.trim()) return "Add post content to enable publish.";
    if (selectedPlatforms.size === 0) return "Select at least one platform.";
    if (postType === "website_promotion" && !websitePageId) return "Select a website page to enable publish.";
    if (publishValidationIssues.length > 0) return publishValidationIssues[0];
    if (isScheduled) {
      const timestamp = new Date(`${scheduledDate}T${scheduledTime}`).getTime();
      if (!scheduledDate || !scheduledTime || !Number.isFinite(timestamp) || timestamp <= Date.now()) {
        return "Choose a future date and time to schedule.";
      }
    }
    return null;
  })();

  const createMutation = useMutation({
    mutationFn: async () => {
      if (publishDisabledReason) {
        throw new Error(publishDisabledReason);
      }

      const scheduledFor = isScheduled && scheduledDate && scheduledTime
        ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString()
        : undefined;

      const platforms = Array.from(selectedPlatforms);
      const results: Array<{ platform: string; success: boolean; error?: string }> = [];
      for (const platform of platforms) {
        try {
          const platformContent = previewContentForPlatform(platform);
          await apiFetch("/admin/social/post", {
            method: "POST",
            body: JSON.stringify({
              platform,
              content: platformContent,
              suggestionId: initialSuggestionId,
              imageUrl: imageUrl || undefined,
              linkUrl: postType === "business" ? (linkUrl || undefined) : undefined,
              scheduledFor,
              postType,
              websitePageId: postType === "website_promotion" ? websitePageId : undefined,
              utmSource: postType === "website_promotion" ? utmSource : undefined,
              utmMedium: postType === "website_promotion" ? utmMedium : undefined,
              utmCampaign: postType === "website_promotion" ? utmCampaign || undefined : undefined,
              utmContent: postType === "website_promotion" ? utmContent || undefined : undefined,
            }),
          });
          results.push({ platform, success: true });
        } catch (err) {
          results.push({
            platform,
            success: false,
            error: err instanceof Error ? err.message : "Unknown publish error",
          });
        }
      }

      const failures = results.filter((item) => !item.success);
      if (failures.length === results.length) {
        throw new Error(failures.map((item) => `${getPlatformLabel(item.platform)}: ${item.error}`).join(" | "));
      }

      return {
        successCount: results.length - failures.length,
        failures,
      };
    },
    onSuccess: (result) => {
      const total = selectedPlatforms.size;
      const failedCount = result.failures.length;
      const successCount = result.successCount;

      onCreated();

      if (failedCount > 0) {
        const failureSummary = result.failures
          .map((item) => `${getPlatformLabel(item.platform)}: ${item.error}`)
          .join(" | ");
        toast({
          title: isScheduled
            ? `${successCount}/${total} post(s) scheduled`
            : `${successCount}/${total} post(s) published`,
          description: failureSummary,
          variant: "destructive",
        });
        return;
      }

      toast({ title: isScheduled ? `${total} post(s) scheduled` : `${total} post(s) published` });
      setOpen(false);
      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    setSelectedPlatforms(new Set(initialPlatform ? [initialPlatform] : ["facebook"]));
    setPostType(initialPostType || "business");
    setContent(initialContent || "");
    setImageUrl(initialImageUrl || "");
    setLinkUrl(initialLinkUrl || "");
    setWebsitePageId("");
    setUtmSource("facebook");
    setUtmMedium("social");
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const scopeTag = socialContext?.scope === "platform_marketing" ? "platform" : "tenant";
    setUtmCampaign(`website_promotion-${scopeTag}-${date}`);
    setUtmContent("");
    setIsScheduled(initialScheduled || false);
    setScheduledDate("");
    setScheduledTime("");
    setImagePrompt("");
    setAiHelperIncludeImage(true);
  };

  const togglePlatform = (value: string) => {
    const next = new Set(selectedPlatforms);
    if (next.has(value)) {
      if (next.size > 1) next.delete(value);
    } else {
      next.add(value);
    }
    setSelectedPlatforms(next);
  };

  const handleGenerateImage = async () => {
    if (!imagePrompt) return;
    setGeneratingImage(true);
    try {
      const result = await apiFetch("/admin/social/generate-image", {
        method: "POST",
        body: JSON.stringify({ prompt: imagePrompt }),
      });
      setImageProgress(100);
      setImageUrl(result.url);
      toast({ title: "Image generated" });
    } catch (err) {
      toast({ title: "Image generation failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setGeneratingImage(false);
    }
  };

  const handleGenerateWithAiHelper = async () => {
    const prompt = aiHelperPrompt.trim() || content.trim();
    if (!prompt) {
      toast({ title: "Add a prompt", description: "Describe the post you want AI Helper to create.", variant: "destructive" });
      return;
    }

    setGeneratingAiHelper(true);
    try {
      const result = await apiFetch("/admin/social/ai-helper", {
        method: "POST",
        body: JSON.stringify({
          prompt,
          platforms: Array.from(selectedPlatforms),
          includeImage: aiHelperIncludeImage,
        }),
      });

      setAiHelperProgress(100);
      if (result.content) setContent(result.content);
      if (result.imageUrl) setImageUrl(result.imageUrl);
      if (Array.isArray(result.platforms) && result.platforms.length > 0) {
        setSelectedPlatforms(new Set(result.platforms));
      }
      if (postType === "website_promotion" && !websitePageId && websitePages.length > 0) {
        setWebsitePageId(websitePages[0].id);
        toast({ title: "Website page selected", description: "Selected your first published page for Website Promotion." });
      }
      if (typeof result.creditsRemaining === "number") {
        queryClient.setQueryData<SocialContextResponse>(["social-context"], (prev) => {
          if (!prev || !prev.aiHelper) return prev;
          return {
            ...prev,
            aiHelper: {
              ...prev.aiHelper,
              creditsRemaining: result.creditsRemaining,
            },
          };
        });
      }

      toast({
        title: "AI Helper ready",
        description: aiHelperIncludeImage
          ? `Content and image generated for your connected channels${typeof result.creditsRemaining === "number" ? ` · ${result.creditsRemaining.toLocaleString()} credits remaining` : ""}.`
          : `Content generated for your connected channels${typeof result.creditsRemaining === "number" ? ` · ${result.creditsRemaining.toLocaleString()} credits remaining` : ""}.`,
      });
    } catch (err) {
      toast({ title: "AI Helper failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setGeneratingAiHelper(false);
    }
  };

  const handleUploadImage = async (file?: File | null) => {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast({ title: "Invalid file", description: "Please select an image file.", variant: "destructive" });
      return;
    }

    setUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append("image", file);

      const res = await fetch("/api/admin/social/upload-image", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || "Image upload failed");
      }

      const json = await res.json() as { url?: string };
      if (!json.url) throw new Error("Upload did not return a URL");

      setImageUrl(json.url);
      toast({ title: "Image uploaded" });
    } catch (err) {
      toast({ title: "Upload failed", description: getErrorMessage(err), variant: "destructive" });
    } finally {
      setUploadingImage(false);
      if (imageUploadRef.current) imageUploadRef.current.value = "";
    }
  };

  const applySelectedJobImage = async (imageOverride?: SocialJobImage | null) => {
    const chosen = imageOverride || selectedJobImage;
    if (!chosen?.imageUrl) return;

    setJobImagePickerOpen(false);
    setSelectedJobImageId("");

    // Promote job photos to the social-image bucket so URLs remain valid for scheduled posts.
    try {
      const sourceResponse = await fetch(chosen.imageUrl);
      if (!sourceResponse.ok) throw new Error("Failed to load selected job image");
      const blob = await sourceResponse.blob();
      const fileName = (chosen.fileName || `job-image-${Date.now()}`).replace(/\s+/g, "-");
      const fileType = blob.type?.startsWith("image/") ? blob.type : "image/jpeg";
      const file = new File([blob], fileName, { type: fileType });
      await handleUploadImage(file);
      toast({ title: "Job image selected" });
      return;
    } catch {
      // If promotion fails, still use the selected URL to keep the flow unblocked.
      setImageUrl(chosen.imageUrl);
      toast({ title: "Job image selected", description: "Using the selected image URL directly." });
    }
  };

  const handlePostTypeChange = (value: "business" | "website_promotion") => {
    if (value === "website_promotion" && !canUseWebsitePromotion) return;
    setPostType(value);
    if (value === "website_promotion") {
      if (!utmCampaign) {
        const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const scopeTag = socialContext?.scope === "platform_marketing" ? "platform" : "tenant";
        setUtmCampaign(`website_promotion-${scopeTag}-${date}`);
      }
    }
  };

  const resolvePreviewFallback = async () => {
    if (!imageUrl || previewFallbackTried) {
      setPreviewFailed(true);
      return;
    }

    setPreviewFallbackTried(true);
    try {
      const result = await apiFetch(`/admin/social/preview-image-url?url=${encodeURIComponent(imageUrl)}`);
      const fallbackUrl = String(result?.url || "").trim();
      if (fallbackUrl && fallbackUrl !== previewImageUrl) {
        setPreviewImageUrl(fallbackUrl);
        return;
      }
      setPreviewFailed(true);
    } catch {
      setPreviewFailed(true);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v) resetForm(); }}>
      <DialogTrigger asChild>
        {triggerButton || (
          <Button className="w-full sm:w-auto">
            <Plus className="w-4 h-4 mr-2" />
            Create Post
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="w-[96vw] max-w-lg lg:max-w-4xl xl:max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{dialogTitle || "Create Social Media Post"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
          <div>
            <Label className="mb-2 block">Post Type</Label>
            <div className="grid grid-cols-2 gap-2">
              {POST_TYPE_OPTIONS.map((option) => {
                const disabled = option.value === "website_promotion" && !canUseWebsitePromotion;
                const isActive = postType === option.value;
                return (
                  <Button
                    key={option.value}
                    type="button"
                    variant={isActive ? "default" : "outline"}
                    disabled={disabled}
                    onClick={() => handlePostTypeChange(option.value)}
                    className="justify-start"
                  >
                    {option.label}
                  </Button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
              <span className="font-medium text-foreground">Business Post:</span> a general update about your business; add a link if you like.
              {" "}
              <span className="font-medium text-foreground">Website Promotion:</span> promotes a selected published page and adds tracking to its link.
            </p>
            {!canUseWebsitePromotion && websitePromotionMessage && (
              <p className="text-xs text-muted-foreground mt-2">{websitePromotionMessage}</p>
            )}
          </div>

          <div>
            <Label className="mb-2 block">Platforms</Label>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => togglePlatform(p.value)}
                  disabled={isWebsitePromotion && p.value !== "facebook"}
                  className={`inline-flex items-center px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    selectedPlatforms.has(p.value)
                      ? `${p.color} border-transparent`
                      : "bg-muted text-muted-foreground border-border hover:bg-accent"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {isWebsitePromotion && (
              <p className="text-xs text-muted-foreground mt-2">Website Promotion Post supports all connected platforms. X and Instagram include the URL in post text.</p>
            )}
          </div>

          <div>
            <Label>Content</Label>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write your post content..."
              rows={4}
            />
            {selectedPlatforms.has("x") && (
              <p className={`text-xs mt-1 ${content.length > 280 ? "text-red-500" : "text-muted-foreground"}`}>
                {content.length}/280 characters (X limit)
              </p>
            )}
          </div>

          <div className="rounded-md border p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm">AI Helper</Label>
              <div className="flex items-center gap-2">
                {socialContext?.aiHelper?.enabled && typeof socialContext?.aiHelper?.creditsRemaining === "number" && (
                  <span className={`text-xs ${socialContext.aiHelper.creditsRemaining <= 0 ? "text-amber-600" : "text-muted-foreground"}`}>
                    AI credits: {socialContext.aiHelper.creditsRemaining.toLocaleString()}
                  </span>
                )}
                {!socialContext?.aiHelper?.enabled && (
                  <span className="text-xs text-muted-foreground">Unavailable</span>
                )}
              </div>
            </div>
            <Input
              value={aiHelperPrompt}
              onChange={(e) => setAiHelperPrompt(e.target.value)}
              placeholder="Describe the post campaign, offer, or message to promote..."
              disabled={!socialContext?.aiHelper?.enabled || generatingAiHelper}
            />
            <div className="flex items-center justify-between rounded-md border bg-muted/30 px-2.5 py-2">
              <p className="text-xs text-muted-foreground">Also generate an image</p>
              <Switch
                checked={aiHelperIncludeImage}
                onCheckedChange={setAiHelperIncludeImage}
                disabled={!socialContext?.aiHelper?.enabled || generatingAiHelper}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Generates post copy and{aiHelperIncludeImage ? " also creates an image" : " skips image generation"} for connected channels.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleGenerateWithAiHelper}
                disabled={!socialContext?.aiHelper?.enabled || generatingAiHelper}
              >
                {generatingAiHelper ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1.5" />}
                Generate
              </Button>
            </div>
            {!socialContext?.aiHelper?.enabled && socialContext?.aiHelper?.reason && (
              <p className="text-xs text-muted-foreground">{socialContext.aiHelper.reason}</p>
            )}
            {generatingAiHelper && (
              <div className="space-y-1.5 rounded-md border bg-muted/30 p-2">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {aiHelperIncludeImage ? "AI Helper is generating content and image..." : "AI Helper is generating content..."}
                </div>
                <Progress value={aiHelperProgress} className="h-1.5" />
              </div>
            )}
          </div>

          <div>
            <Label>{selectedPlatforms.has("instagram") ? "Image URL (required for Instagram)" : "Image URL (optional)"}</Label>
            <Input
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
            />
            {selectedPlatforms.has("instagram") && (
              <p className="text-xs text-muted-foreground mt-1">Use a JPEG image that Meta can access.</p>
            )}
            <div className="flex items-center gap-2 mt-2">
              <Input
                value={imagePrompt}
                onChange={(e) => setImagePrompt(e.target.value)}
                placeholder="Describe the image to generate..."
                className="flex-1"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={handleGenerateImage}
                disabled={generatingImage || !imagePrompt}
              >
                {generatingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
              </Button>
              <input
                ref={imageUploadRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => { void handleUploadImage(e.target.files?.[0] || null); }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => imageUploadRef.current?.click()}
                disabled={uploadingImage}
              >
                {uploadingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              </Button>
              <Dialog open={jobImagePickerOpen} onOpenChange={(nextOpen) => { setJobImagePickerOpen(nextOpen); if (!nextOpen) setSelectedJobImageId(""); }}>
                <DialogTrigger asChild>
                  <Button type="button" variant="outline" size="sm" title="Use an image uploaded to a job">
                    <ImageIcon className="w-4 h-4" />
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Select Job Image</DialogTitle>
                  </DialogHeader>

                  {socialJobImagesLoading ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading uploaded job images...
                    </div>
                  ) : socialJobImages.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4">No uploaded job images were found for this tenant.</p>
                  ) : (
                    <>
                      <p className="text-xs text-muted-foreground">Pick an image already uploaded to a job record.</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-2">
                        {socialJobImages.map((img) => {
                          const selected = selectedJobImageId === img.id;
                          return (
                            <button
                              key={img.id}
                              type="button"
                              onClick={() => {
                                setSelectedJobImageId(img.id);
                                void applySelectedJobImage(img);
                              }}
                              className={`rounded-md border p-2 text-left transition ${selected ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/40"}`}
                            >
                              <img
                                src={img.imageUrl}
                                alt={img.fileName || "Job image"}
                                className="w-full h-32 object-cover rounded"
                                loading="lazy"
                              />
                              <div className="mt-2 space-y-0.5">
                                <p className="text-xs font-medium truncate">{img.fileName || "Job image"}</p>
                                <p className="text-[11px] text-muted-foreground truncate">{img.jobRef ? `Job ${img.jobRef}` : "Job image"}</p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setJobImagePickerOpen(false)}>Cancel</Button>
                    <Button type="button" onClick={() => { void applySelectedJobImage(); }} disabled={!selectedJobImage}>Use Selected Image</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
            <p className="text-xs text-muted-foreground mt-1">You can paste an image URL, generate with AI, upload your own image, or use one uploaded to a job.</p>
            {imageUrl && (
              <div className="mt-3 rounded-md border p-2 bg-muted/20">
                <p className="text-xs text-muted-foreground mb-2">Image preview</p>
                {!previewFailed ? (
                  <img
                    src={previewImageUrl || imageUrl}
                    alt="Social post preview"
                    className="w-full max-h-64 object-contain rounded-md bg-background"
                    loading="lazy"
                    onError={() => { void resolvePreviewFallback(); }}
                  />
                ) : (
                  <p className="text-xs text-amber-700">Preview unavailable for this URL, but the image URL is still saved.</p>
                )}
              </div>
            )}
            {generatingImage && (
              <div className="space-y-1.5 mt-2">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Generating image...
                </div>
                <Progress value={imageProgress} className="h-1.5" />
              </div>
            )}
          </div>

          {postType === "business" ? (
            <div>
              <Label>Link URL (optional)</Label>
              <Input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          ) : (
            <>
              <div>
                <Label>Website Page</Label>
                <Select value={websitePageId} onValueChange={setWebsitePageId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a published website page" />
                  </SelectTrigger>
                  <SelectContent>
                    {websitePages.map((page) => (
                      <SelectItem key={page.id} value={page.id}>
                        {page.title || page.slug}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedPage?.pageUrl && (
                  <p className="text-xs text-muted-foreground mt-2">Selected URL: {selectedPage.pageUrl}</p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <Label>UTM Settings (editable)</Label>
                  <p className="text-[11px] leading-4 text-muted-foreground text-right max-w-[260px]">
                    UTM tags track where clicks came from: source (platform), medium (channel), campaign (promotion), content (variation).
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input value={utmSource} onChange={(e) => setUtmSource(e.target.value)} placeholder="utm_source" />
                  <Input value={utmMedium} onChange={(e) => setUtmMedium(e.target.value)} placeholder="utm_medium" />
                  <Input value={utmCampaign} onChange={(e) => setUtmCampaign(e.target.value)} placeholder="utm_campaign" />
                  <Input value={utmContent} onChange={(e) => setUtmContent(e.target.value)} placeholder="utm_content (optional)" />
                </div>
                {effectiveLinkPreview && (
                  <p className="text-xs text-muted-foreground">Link target will be built from selected page + UTM values for each platform.</p>
                )}
                {websitePromotionHasExtraLinks && (
                  <p className="text-xs text-amber-600">Selected page URL is not present in the message body. This is allowed, but review before publishing.</p>
                )}
              </div>
            </>
          )}

          <div className="flex items-center gap-2">
            <Switch checked={isScheduled} onCheckedChange={setIsScheduled} />
            <Label>Schedule for later</Label>
          </div>

          {isScheduled && (
            <div className="flex gap-2">
              <Input
                type="date"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="flex-1"
              />
              <Input
                type="time"
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                className="w-32"
              />
            </div>
          )}

          <div className="rounded-md border p-3 space-y-3 lg:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm">Live Post Preview</Label>
              <span className="text-xs text-muted-foreground">Mirrors the publish payload per platform</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {selectedPlatformsArray.map((platform) => {
                const platformLink = previewLinkForPlatform(platform);
                const previewText = previewContentForPlatform(platform);
                const platformCharLimit = platform === "x" ? 280 : null;
                const platformCharCount = previewText.length;
                const exceedsPlatformLimit = platformCharLimit !== null && platformCharCount > platformCharLimit;
                const rawPreviewText = (() => {
                  const base = content?.trim() || "";
                  if (postType !== "website_promotion") return base;
                  if (!previewFinalLinkUrl) return base;
                  if (platform === "x" || platform === "instagram") {
                    return base.includes(previewFinalLinkUrl) ? base : `${base}\n\n${previewFinalLinkUrl}`.trim();
                  }
                  return base;
                })();
                const wasTrimmedForX = platform === "x" && rawPreviewText.length > previewText.length;
                return (
                  <div key={`preview-${platform}`} className="rounded-md border p-3 space-y-2 bg-muted/20">
                    <div className="flex items-center justify-between gap-2">
                      <div>{getPlatformBadge(platform)}</div>
                      <div className="flex items-center gap-2">
                        {platformCharLimit !== null && (
                          <span className={`text-[11px] ${exceedsPlatformLimit ? "text-red-600 font-medium" : "text-muted-foreground"}`}>
                            {platformCharCount}/{platformCharLimit}
                          </span>
                        )}
                        <span className="text-[11px] text-muted-foreground">{isScheduled ? "Scheduled" : "Publish now"}</span>
                      </div>
                    </div>

                    <div className="text-sm whitespace-pre-wrap break-words min-h-[40px]">
                      {previewText || "Your post content preview will appear here."}
                    </div>

                    {imageUrl && !previewFailed && (
                      <img
                        src={previewImageUrl || imageUrl}
                        alt={`${platform} post preview`}
                        className="w-full max-h-52 object-cover rounded-md border bg-background"
                        loading="lazy"
                        onError={() => { void resolvePreviewFallback(); }}
                      />
                    )}

                    {platformLink && (
                      <div className="rounded border bg-background p-2 text-xs break-all text-muted-foreground flex items-start gap-1.5">
                        <ExternalLink className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span>{platformLink}</span>
                      </div>
                    )}

                    {platform === "instagram" && (
                      <p className="text-xs text-muted-foreground">Instagram requires a JPEG image that Meta can access.</p>
                    )}

                    {platform === "x" && platformCharCount > 280 && (
                      <p className="text-xs text-amber-700">X will reject posts above 280 characters.</p>
                    )}

                    {wasTrimmedForX && (
                      <p className="text-xs text-amber-700">X text auto-trimmed to 280 characters for publish.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <DialogFooter>
          {publishDisabledReason && (
            <p className="mr-auto text-xs text-amber-700">{publishDisabledReason}</p>
          )}
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => createMutation.mutate()}
            disabled={
              createMutation.isPending
              || !!publishDisabledReason
            }
          >
            {createMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {isScheduled ? (
              <><Calendar className="w-4 h-4 mr-2" /> Schedule ({selectedPlatformsArray.length})</>
            ) : (
              <><Send className="w-4 h-4 mr-2" /> Publish ({selectedPlatformsArray.length})</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConnectAccountDialog({
  onCreated,
  initialPlatform = "facebook",
  triggerLabel = "Connect Account",
}: {
  onCreated: () => void;
  initialPlatform?: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState(initialPlatform);
  const [profileName, setProfileName] = useState("");
  const [pageId, setPageId] = useState("");
  const [pageName, setPageName] = useState("");
  const [instagramBusinessId, setInstagramBusinessId] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [testedXHandle, setTestedXHandle] = useState("");
  const { toast } = useToast();

  const testXCredentialsMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/accounts/test-x-credentials", {
        method: "POST",
        body: JSON.stringify({
          profileName,
          credentials,
        }),
      }) as Promise<{ ok: boolean; profileName: string }>,
    onSuccess: (result) => {
      const handle = String(result?.profileName || "").trim();
      if (handle) {
        setTestedXHandle(handle);
        setProfileName(handle);
      }
      toast({ title: "X credentials verified", description: handle ? `Connected account: ${handle}` : undefined });
    },
    onError: (err: Error) => {
      setTestedXHandle("");
      toast({ title: "Credential test failed", description: err.message, variant: "destructive" });
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      return apiFetch("/admin/social/accounts", {
        method: "POST",
        body: JSON.stringify({
          platform,
          profileName,
          credentials,
          pageId: pageId || undefined,
          pageName: pageName || undefined,
          instagramBusinessId: instagramBusinessId || undefined,
        }),
      });
    },
    onSuccess: () => {
      toast({ title: "Account connected" });
      setOpen(false);
      resetForm();
      onCreated();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    setPlatform(initialPlatform);
    setProfileName("");
    setPageId("");
    setPageName("");
    setInstagramBusinessId("");
    setCredentials({});
    setTestedXHandle("");
  };

  const activeExplainer = SOCIAL_ACCOUNT_EXPLAINERS[platform];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus className="w-4 h-4 mr-2" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Connect Social Account</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Platform</Label>
            <Select value={platform} onValueChange={(v) => { setPlatform(v); setCredentials({}); }}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLATFORMS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {activeExplainer && (
            <div className="rounded-md border bg-muted/40 p-3 space-y-2">
              <p className="text-sm font-medium">{activeExplainer.title}</p>
              <p className="text-xs text-muted-foreground">{activeExplainer.intro}</p>
              <div>
                <p className="text-xs font-semibold">Before you start</p>
                <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold">Step-by-step</p>
                <ol className="list-decimal pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div>
                <p className="text-xs font-semibold">What to paste in this form</p>
                <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.fieldMapping.map((item) => (
                    <li key={item.field}>
                      <span className="font-medium text-foreground">{item.field}:</span> {item.value}
                    </li>
                  ))}
                </ul>
              </div>
              <a
                href={activeExplainer.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                Official setup docs
                <ExternalLink className="w-3 h-3" />
              </a>
              <div className="pt-1 space-y-1">
                {activeExplainer.quickLinks.map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block text-xs text-primary hover:underline break-all"
                  >
                    {link.label}: {link.url}
                  </a>
                ))}
              </div>
            </div>
          )}

          <div>
            <Label>Profile Name</Label>
            <Input
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="@username or page name"
            />
            {platform === "x" && (
              <p className="text-xs text-muted-foreground mt-1">
                Enter the X handle you want this connection to represent, for example @NEEcoheat. This is a display label in TradeWorkDesk.
              </p>
            )}
            {platform === "facebook" && (
              <p className="text-xs text-muted-foreground mt-1">
                Enter the Facebook Page name as shown publicly, for example North East Ecoheat Ltd.
              </p>
            )}
            {platform === "instagram" && (
              <p className="text-xs text-muted-foreground mt-1">
                Enter the Instagram business profile name or @username for easier identification.
              </p>
            )}
            {platform === "google_business" && (
              <p className="text-xs text-muted-foreground mt-1">
                Enter the business profile label you want to see in TradeWorkDesk, for example your Google Business location name.
              </p>
            )}
          </div>

          {(platform === "facebook" || platform === "instagram" || platform === "google_business") && (
            <>
              <div>
                <Label>
                  {platform === "google_business" ? "Account Name (e.g. accounts/123456)" : "Page ID"}
                </Label>
                <Input
                  value={pageId}
                  onChange={(e) => setPageId(e.target.value)}
                  placeholder={platform === "google_business" ? "accounts/123456" : "Facebook Page ID"}
                />
                {platform !== "google_business" && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Tip: in Meta Graph API Explorer, query /{"{page-name}"}?fields=id to confirm Page ID.
                  </p>
                )}
              </div>
              <div>
                <Label>
                  {platform === "google_business" ? "Business Name" : "Page Name"}
                </Label>
                <Input
                  value={pageName}
                  onChange={(e) => setPageName(e.target.value)}
                  placeholder="Page display name"
                />
              </div>
            </>
          )}

          {(platform === "instagram" || platform === "google_business") && (
            <div>
              <Label>
                {platform === "google_business" ? "Location ID (e.g. locations/789012)" : "Instagram Business ID"}
              </Label>
              <Input
                value={instagramBusinessId}
                onChange={(e) => setInstagramBusinessId(e.target.value)}
                placeholder={platform === "google_business" ? "locations/789012" : "Instagram Business Account ID"}
              />
              {platform === "instagram" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Tip: query /{"{page-id}"}?fields=instagram_business_account in Graph API Explorer.
                </p>
              )}
            </div>
          )}

          <div className="space-y-3">
            <Label className="text-sm font-semibold">Credentials</Label>
            {platform === "x" && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Use OAuth 1.0a user tokens here. client_id, client_secret, and bearer_token are OAuth 2.0 values and are not used in this manual form.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => testXCredentialsMutation.mutate()}
                  disabled={
                    testXCredentialsMutation.isPending
                    || !(credentials.appKey || "").trim()
                    || !(credentials.appSecret || "").trim()
                    || !(credentials.accessToken || "").trim()
                    || !(credentials.accessSecret || "").trim()
                  }
                >
                  {testXCredentialsMutation.isPending && <Loader2 className="w-3 h-3 mr-2 animate-spin" />}
                  Test credentials
                </Button>
                {testedXHandle && (
                  <p className="text-xs text-green-700">Verified account: {testedXHandle}</p>
                )}
              </div>
            )}
            {(SOCIAL_ACCOUNT_CREDENTIAL_FIELDS[platform] || []).map((field) => (
              <div key={field.key}>
                <Label className="text-xs text-muted-foreground">{field.label}</Label>
                <Input
                  type={field.key.toLowerCase().includes("secret") ? "password" : "text"}
                  value={credentials[field.key] || ""}
                  onChange={(e) => setCredentials((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder || field.label}
                />
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending || !profileName || Object.values(credentials).some((v) => !v)}
          >
            {createMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditAccountDialog({
  account,
  onUpdated,
}: {
  account: Record<string, string | boolean>;
  onUpdated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [pageId, setPageId] = useState("");
  const [pageName, setPageName] = useState("");
  const [instagramBusinessId, setInstagramBusinessId] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [testedXHandle, setTestedXHandle] = useState("");
  const { toast } = useToast();

  const platform = String(account.platform || "");
  const activeExplainer = SOCIAL_ACCOUNT_EXPLAINERS[platform];
  const credentialFields = SOCIAL_ACCOUNT_CREDENTIAL_FIELDS[platform] || [];

  const hydrateForm = () => {
    setProfileName(String(account.profile_name || ""));
    setPageId(String(account.page_id || ""));
    setPageName(String(account.page_name || ""));
    setInstagramBusinessId(String(account.instagram_business_id || ""));
    setCredentials({});
    setTestedXHandle("");
  };

  const testXCredentialsMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/accounts/test-x-credentials", {
        method: "POST",
        body: JSON.stringify({
          profileName,
          credentials,
        }),
      }) as Promise<{ ok: boolean; profileName: string }>,
    onSuccess: (result) => {
      const handle = String(result?.profileName || "").trim();
      if (handle) {
        setTestedXHandle(handle);
        setProfileName(handle);
      }
      toast({ title: "X credentials verified", description: handle ? `Connected account: ${handle}` : undefined });
    },
    onError: (err: Error) => {
      setTestedXHandle("");
      toast({ title: "Credential test failed", description: err.message, variant: "destructive" });
    },
  });

  const testSavedXCredentialsMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/admin/social/accounts/${String(account.id)}/test-x-credentials`, {
        method: "POST",
      }) as Promise<{ ok: boolean; profileName: string }>,
    onSuccess: (result) => {
      const handle = String(result?.profileName || "").trim();
      if (handle) {
        setTestedXHandle(handle);
        setProfileName(handle);
      }
      toast({ title: "Saved X credentials verified", description: handle ? `Connected account: ${handle}` : undefined });
    },
    onError: (err: Error) => {
      setTestedXHandle("");
      toast({ title: "Saved credential test failed", description: err.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async () => {
      const hasAnyCredentialValue = credentialFields.some((field) => (credentials[field.key] || "").trim().length > 0);
      const hasAllCredentialValues = credentialFields.every((field) => (credentials[field.key] || "").trim().length > 0);

      if (hasAnyCredentialValue && !hasAllCredentialValues) {
        throw new Error("To update credentials, fill in every credential field for this platform.");
      }

      return apiFetch(`/admin/social/accounts/${String(account.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          profileName,
          pageId: pageId || null,
          pageName: pageName || null,
          instagramBusinessId: instagramBusinessId || null,
          credentials: hasAllCredentialValues ? credentials : undefined,
        }),
      });
    },
    onSuccess: () => {
      toast({ title: "Account updated" });
      setOpen(false);
      onUpdated();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) hydrateForm();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Edit account">
          <Pencil className="w-4 h-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Social Account</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label>Platform</Label>
            <Input value={PLATFORMS.find((p) => p.value === platform)?.label || platform} disabled />
          </div>

          {activeExplainer && (
            <div className="rounded-md border bg-muted/40 p-3 space-y-2">
              <p className="text-sm font-medium">{activeExplainer.title}</p>
              <p className="text-xs text-muted-foreground">{activeExplainer.intro}</p>
              <div>
                <p className="text-xs font-semibold">Before you start</p>
                <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold">Step-by-step</p>
                <ol className="list-decimal pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div>
                <p className="text-xs font-semibold">What to paste in this form</p>
                <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground mt-1">
                  {activeExplainer.fieldMapping.map((item) => (
                    <li key={item.field}>
                      <span className="font-medium text-foreground">{item.field}:</span> {item.value}
                    </li>
                  ))}
                </ul>
              </div>
              <a
                href={activeExplainer.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                Official setup docs
                <ExternalLink className="w-3 h-3" />
              </a>
              <div className="pt-1 space-y-1">
                {activeExplainer.quickLinks.map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block text-xs text-primary hover:underline break-all"
                  >
                    {link.label}: {link.url}
                  </a>
                ))}
              </div>
            </div>
          )}

          <div>
            <Label>Profile Name</Label>
            <Input
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="@username or page name"
            />
          </div>

          {(platform === "facebook" || platform === "instagram" || platform === "google_business") && (
            <>
              <div>
                <Label>
                  {platform === "google_business" ? "Account Name (e.g. accounts/123456)" : "Page ID"}
                </Label>
                <Input
                  value={pageId}
                  onChange={(e) => setPageId(e.target.value)}
                  placeholder={platform === "google_business" ? "accounts/123456" : "Facebook Page ID"}
                />
              </div>
              <div>
                <Label>
                  {platform === "google_business" ? "Business Name" : "Page Name"}
                </Label>
                <Input
                  value={pageName}
                  onChange={(e) => setPageName(e.target.value)}
                  placeholder="Page display name"
                />
              </div>
            </>
          )}

          {(platform === "instagram" || platform === "google_business") && (
            <div>
              <Label>
                {platform === "google_business" ? "Location ID (e.g. locations/789012)" : "Instagram Business ID"}
              </Label>
              <Input
                value={instagramBusinessId}
                onChange={(e) => setInstagramBusinessId(e.target.value)}
                placeholder={platform === "google_business" ? "locations/789012" : "Instagram Business Account ID"}
              />
            </div>
          )}

          <div className="space-y-3">
            <Label className="text-sm font-semibold">Replace Credentials (optional)</Label>
            <p className="text-xs text-muted-foreground">
              Leave all credential fields blank to keep existing credentials unchanged.
            </p>
            {platform === "x" && (
              <div className="space-y-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => testSavedXCredentialsMutation.mutate()}
                  disabled={testSavedXCredentialsMutation.isPending}
                >
                  {testSavedXCredentialsMutation.isPending && <Loader2 className="w-3 h-3 mr-2 animate-spin" />}
                  Test saved credentials
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => testXCredentialsMutation.mutate()}
                  disabled={
                    testXCredentialsMutation.isPending
                    || !(credentials.appKey || "").trim()
                    || !(credentials.appSecret || "").trim()
                    || !(credentials.accessToken || "").trim()
                    || !(credentials.accessSecret || "").trim()
                  }
                >
                  {testXCredentialsMutation.isPending && <Loader2 className="w-3 h-3 mr-2 animate-spin" />}
                  Test entered credentials
                </Button>
                <p className="text-xs text-muted-foreground">For Test entered credentials, fill all 4 credential fields first.</p>
                {testedXHandle && (
                  <p className="text-xs text-green-700">Verified account: {testedXHandle}</p>
                )}
              </div>
            )}
            {credentialFields.map((field) => (
              <div key={field.key}>
                <Label className="text-xs text-muted-foreground">{field.label}</Label>
                <Input
                  type={field.key.toLowerCase().includes("secret") ? "password" : "text"}
                  value={credentials[field.key] || ""}
                  onChange={(e) => setCredentials((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder || field.label}
                  autoComplete="new-password"
                  name={`edit-${platform}-${field.key}`}
                />
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <AsyncSaveButton onSave={() => updateMutation.mutateAsync()} label="Save Changes" disabled={!profileName.trim()} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PostsTab({ isPlatformMarketing = false }: { isPlatformMarketing?: boolean }) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>(() => {
    const status = new URLSearchParams(window.location.search).get("status");
    return status && ["draft", "scheduled", "posted", "failed", "dismissed"].includes(status)
      ? status
      : "all";
  });
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [postTypeFilter, setPostTypeFilter] = useState<string>("all");
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editImageUrl, setEditImageUrl] = useState("");
  const [editPreviewImageUrl, setEditPreviewImageUrl] = useState("");
  const [editPreviewFallbackTried, setEditPreviewFallbackTried] = useState(false);
  const [editPreviewFailed, setEditPreviewFailed] = useState(false);
  const [editLinkUrl, setEditLinkUrl] = useState("");
  const [editScheduledDate, setEditScheduledDate] = useState("");
  const [editScheduledTime, setEditScheduledTime] = useState("");
  const [editingPostStatus, setEditingPostStatus] = useState("");
  const { toast } = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ["social-posts", statusFilter, platformFilter, postTypeFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (platformFilter !== "all") params.set("platform", platformFilter);
      if (postTypeFilter !== "all") params.set("postType", postTypeFilter);
      return apiFetch(`/admin/social/posts?${params.toString()}`);
    },
  });

  const dismissMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/admin/social/posts/${id}/dismiss`, { method: "PATCH" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["social-posts"] }),
  });

  const editMutation = useMutation({
    mutationFn: async (publishNow: boolean) => {
      if (!editingPostId) throw new Error("No post selected");
      const scheduledFor = editScheduledDate && editScheduledTime
        ? new Date(`${editScheduledDate}T${editScheduledTime}`).toISOString()
        : "";

      return apiFetch(`/admin/social/posts/${editingPostId}`, {
        method: "PATCH",
        body: JSON.stringify({
          content: editContent,
          imageUrl: editImageUrl,
          linkUrl: editLinkUrl,
          scheduledFor,
          publishNow,
        }),
      });
    },
    onSuccess: () => {
      toast({ title: "Post updated" });
      setEditingPostId(null);
      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
    },
    onError: (err: Error) => {
      toast({ title: "Update failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/admin/social/posts/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast({ title: "Post deleted" });
      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
    },
    onError: (err: Error) => {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });

  const aiDraftMutation = useMutation({
    mutationFn: () => apiFetch("/admin/social/ai-drafts/generate", { method: "POST" }),
    onSuccess: (result: { created?: boolean; notificationSent?: boolean }) => {
      setStatusFilter("draft");
      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
      toast({
        title: result.created ? "Two analytics Facebook drafts created" : "Today's Facebook drafts are ready",
        description: result.notificationSent
          ? "Superadmin approval emails have been sent for 09:00 and 17:00. Nothing has been published."
          : "Review both drafts before scheduling.",
      });
    },
    onError: (err: Error) => {
      toast({ title: "Draft generation failed", description: err.message, variant: "destructive" });
    },
  });

  const posts = (data?.posts || []) as Array<{
    id: string;
    platform: string;
    status: string;
    post_type?: string;
    content: string;
    image_url?: string | null;
    post_id?: string | null;
    link_url?: string | null;
    post_url?: string | null;
    website_page_url?: string | null;
    final_link_url?: string | null;
    error?: string | null;
    scheduled_for?: string | null;
    ai_source?: string | null;
    ai_rationale?: string | null;
  }>;

  const openEditDialog = (post: {
    id: string;
    status: string;
    content: string;
    image_url?: string | null;
    link_url?: string | null;
    scheduled_for?: string | null;
  }) => {
    setEditingPostId(post.id);
    setEditingPostStatus(post.status || "");
    setEditContent(post.content || "");
    setEditImageUrl(post.image_url || "");
    setEditLinkUrl(post.link_url || "");

    if (post.scheduled_for) {
      const dt = new Date(post.scheduled_for);
      if (!Number.isNaN(dt.getTime())) {
        const pad = (value: number) => String(value).padStart(2, "0");
        setEditScheduledDate(`${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`);
        setEditScheduledTime(`${pad(dt.getHours())}:${pad(dt.getMinutes())}`);
        return;
      }
    }

    setEditScheduledDate("");
    setEditScheduledTime("");
  };

  useEffect(() => {
    setEditPreviewImageUrl(editImageUrl);
    setEditPreviewFallbackTried(false);
    setEditPreviewFailed(false);

    if (!editImageUrl) return;
    if (!editImageUrl.includes("/storage/v1/object/")) return;

    let cancelled = false;
    (async () => {
      try {
        const result = await apiFetch(`/admin/social/preview-image-url?url=${encodeURIComponent(editImageUrl)}`);
        const resolved = String(result?.url || "").trim();
        if (!cancelled && resolved) {
          setEditPreviewImageUrl(resolved);
          setEditPreviewFallbackTried(true);
        }
      } catch {
        // Keep the original URL as a fallback.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [editImageUrl]);

  const resolveEditPreviewFallback = async () => {
    if (!editImageUrl || editPreviewFallbackTried) {
      setEditPreviewFailed(true);
      return;
    }

    setEditPreviewFallbackTried(true);
    try {
      const result = await apiFetch(`/admin/social/preview-image-url?url=${encodeURIComponent(editImageUrl)}`);
      const fallbackUrl = String(result?.url || "").trim();
      if (fallbackUrl && fallbackUrl !== editPreviewImageUrl) {
        setEditPreviewImageUrl(fallbackUrl);
        return;
      }
      setEditPreviewFailed(true);
    } catch {
      setEditPreviewFailed(true);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="scheduled">Scheduled</SelectItem>
              <SelectItem value="posted">Posted</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
              <SelectItem value="dismissed">Dismissed</SelectItem>
            </SelectContent>
          </Select>

          <Select value={platformFilter} onValueChange={setPlatformFilter}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue placeholder="Platform" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Platforms</SelectItem>
              {PLATFORMS.map((p) => (
                <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={postTypeFilter} onValueChange={setPostTypeFilter}>
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue placeholder="Post type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="business">Business Post</SelectItem>
              <SelectItem value="website_promotion">Website Promotion</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {isPlatformMarketing && (
            <Button
              variant="outline"
              onClick={() => aiDraftMutation.mutate()}
              disabled={aiDraftMutation.isPending}
            >
              {aiDraftMutation.isPending
                ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                : <Sparkles className="w-4 h-4 mr-2" />}
              Generate analytics draft
            </Button>
          )}
          <CreatePostDialog onCreated={() => queryClient.invalidateQueries({ queryKey: ["social-posts"] })} />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      ) : posts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Share2 className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">No posts yet</p>
            <p className="text-sm mt-1">Create your first social media post to get started.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => (
            <Card key={post.id}>
              <CardContent className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-col gap-3 sm:flex-1 sm:flex-row sm:items-start">
                    {(post.image_url || (post.platform === "facebook" && post.post_id)) && (
                      <PostImageThumbnail
                        imageUrl={post.image_url || `https://graph.facebook.com/${encodeURIComponent(String(post.post_id || ""))}/picture`}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        {getPlatformBadge(post.platform)}
                        {getPostTypeBadge(post.post_type)}
                        <StatusBadge status={post.status} />
                        {post.scheduled_for && (
                          <span className="text-xs text-muted-foreground flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {new Date(post.scheduled_for).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <p className="text-sm line-clamp-2">{post.content}</p>
                      {post.ai_source === "marketing_site_analytics" && (
                        <p className="text-xs text-blue-700 mt-1">
                          AI draft from marketing analytics
                          {post.ai_rationale ? `: ${post.ai_rationale}` : ""}
                        </p>
                      )}
                      {post.website_page_url && (
                        <p className="text-xs text-muted-foreground mt-1 truncate">Website page: {post.website_page_url}</p>
                      )}
                      {post.final_link_url && (
                        <p className="text-xs text-muted-foreground mt-1 truncate">Final URL: {post.final_link_url}</p>
                      )}
                      {post.error && (
                        <p className="text-xs text-red-500 mt-1">Error: {post.error}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <CreatePostDialog
                      onCreated={() => queryClient.invalidateQueries({ queryKey: ["social-posts"] })}
                      initialContent={post.content}
                      initialPlatform={post.platform}
                      initialImageUrl={post.image_url || ""}
                      initialLinkUrl={post.link_url || ""}
                      initialPostType={post.post_type === "website_promotion" ? "website_promotion" : "business"}
                      triggerButton={
                        <Button variant="ghost" size="icon" title="Reuse post">
                          <RefreshCw className="w-4 h-4" />
                        </Button>
                      }
                    />
                    {post.status !== "posted" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Edit post"
                        onClick={() => openEditDialog(post)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                    )}
                    {post.post_url && (
                      <Button variant="ghost" size="icon" asChild>
                        <a href={post.post_url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Delete post"
                      onClick={() => {
                        if (window.confirm("Delete this post from TradeWorkDesk? This cannot be undone.")) {
                          deleteMutation.mutate(post.id);
                        }
                      }}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                    {(post.status === "failed" || post.status === "scheduled") && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => dismissMutation.mutate(post.id)}
                      >
                        <XCircle className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!editingPostId} onOpenChange={(next) => { if (!next) setEditingPostId(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Social Post</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            {editImageUrl && (
              <div className="rounded-md border p-2 bg-muted/20 space-y-2">
                <p className="text-xs text-muted-foreground">Image preview</p>
                {!editPreviewFailed ? (
                  <img
                    src={editPreviewImageUrl || editImageUrl}
                    alt="Edited social post preview"
                    className="w-full max-h-64 object-contain rounded-md bg-background"
                    loading="lazy"
                    onError={() => { void resolveEditPreviewFallback(); }}
                  />
                ) : (
                  <p className="text-xs text-amber-700">Preview unavailable for this URL, but the image URL is still saved.</p>
                )}
              </div>
            )}
            <div>
              <Label>Content</Label>
              <Textarea value={editContent} onChange={(e) => setEditContent(e.target.value)} rows={4} />
            </div>
            <div>
              <Label>Image URL</Label>
              <Input value={editImageUrl} onChange={(e) => setEditImageUrl(e.target.value)} placeholder="https://..." />
            </div>
            <div>
              <Label>Link URL (Business posts)</Label>
              <Input value={editLinkUrl} onChange={(e) => setEditLinkUrl(e.target.value)} placeholder="https://..." />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>Schedule date</Label>
                <Input type="date" value={editScheduledDate} onChange={(e) => setEditScheduledDate(e.target.value)} />
              </div>
              <div>
                <Label>Schedule time</Label>
                <Input type="time" value={editScheduledTime} onChange={(e) => setEditScheduledTime(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Clear date/time to keep this as a draft. Use Publish Now to send it immediately.</p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditingPostId(null)}>Cancel</Button>
            {(editingPostStatus === "draft" || editingPostStatus === "scheduled") && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => editMutation.mutate(true)}
                disabled={editMutation.isPending || !editContent.trim()}
              >
                {editMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Publish Now
              </Button>
            )}
            <AsyncSaveButton type="button" onSave={() => editMutation.mutateAsync(false)} label="Save Changes" disabled={!editContent.trim()} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SuggestionsTab({ aiHelper }: { aiHelper?: AiHelperCreditSummary }) {
  const queryClient = useQueryClient();
  const [suggestionPrompt, setSuggestionPrompt] = useState("");
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<number>>(new Set());
  const [usedSuggestions, setUsedSuggestions] = useState<Set<number>>(new Set());
  const [bulkInterval, setBulkInterval] = useState("60");
  const [bulkStartsAt, setBulkStartsAt] = useState(() => {
    const initial = new Date(Date.now() + 60 * 60 * 1000);
    const local = new Date(initial.getTime() - initial.getTimezoneOffset() * 60 * 1000);
    return local.toISOString().slice(0, 16);
  });
  const [showBulkDialog, setShowBulkDialog] = useState(false);
  const { toast } = useToast();
  const bulkStartTimestamp = new Date(bulkStartsAt).getTime();
  const isBulkStartValid = !Number.isNaN(bulkStartTimestamp) && bulkStartTimestamp > Date.now();

  const { data: suggestionsResult, isLoading, error: suggestionsError, refetch } = useQuery<SocialSuggestionsResponse>({
    queryKey: ["social-suggestions"],
    queryFn: () => apiFetch("/admin/social/suggestions"),
  });
  const suggestions = suggestionsResult?.suggestions;
  const credits = { ...aiHelper, ...suggestionsResult?.credits };
  const generationCost = credits.generationCost ?? 10;
  const creditsRemaining = credits?.creditsRemaining ?? null;
  const canGenerate = aiHelper?.enabled === true
    && (creditsRemaining === null || creditsRemaining >= generationCost);
  const generationCostLabel = generationCost > 0 ? ` (${generationCost} credits)` : "";
  const generationValueGbp = credits?.bundleSize && credits.bundlePrice != null
    ? generationCost * credits.bundlePrice / credits.bundleSize
    : null;

  // Indices are only valid for the current list, so reset when a new list arrives
  useEffect(() => {
    setUsedSuggestions(new Set());
    setSelectedSuggestions(new Set());
  }, [suggestions]);

  const markUsed = (indices: number[]) =>
    setUsedSuggestions((prev) => new Set([...prev, ...indices]));

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/suggestions", {
        method: "POST",
        body: JSON.stringify({ prompt: suggestionPrompt.trim() || undefined }),
      }) as Promise<SocialSuggestionsResponse>,
    onSuccess: (result) => {
      queryClient.setQueryData(["social-suggestions"], result);
      queryClient.setQueryData<SocialContextResponse>(["social-context"], (current) =>
        current?.aiHelper
          ? { ...current, aiHelper: { ...current.aiHelper, ...result.credits } }
          : current,
      );
    },
    onError: (error: Error) => {
      toast({
        title: "Could not generate suggestions",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const generateSuggestions = () => generateMutation.mutate();

  const bulkMutation = useMutation({
    mutationFn: async () => {
      const selected = (suggestions || []).filter((_: unknown, i: number) => selectedSuggestions.has(i));
      return apiFetch("/admin/social/bulk-schedule", {
        method: "POST",
        body: JSON.stringify({
          posts: selected.map((s: SocialSuggestion) => ({
            suggestionId: s.id,
            platform: s.platform,
            content: s.content,
            imageUrl: s.imageUrl,
            entityType: s.entityType,
            entityId: s.entityId,
          })),
          intervalMinutes: parseInt(bulkInterval, 10),
          initialScheduledFor: new Date(bulkStartsAt).toISOString(),
        }),
      });
    },
    onSuccess: (data: { scheduled: number }) => {
      toast({ title: `${data.scheduled} posts scheduled` });
      markUsed([...selectedSuggestions]);
      setSelectedSuggestions(new Set());
      setShowBulkDialog(false);
      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
      queryClient.invalidateQueries({ queryKey: ["social-suggestions"] });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  return (
    <div className="space-y-4" aria-busy={isLoading || generateMutation.isPending}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button onClick={generateSuggestions} disabled={isLoading || generateMutation.isPending || !canGenerate} className="w-full sm:w-auto">
            {generateMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            Generate Suggestions{generationCostLabel}
          </Button>
          {suggestions && suggestions.length > 0 && (
            <Button variant="outline" onClick={generateSuggestions} disabled={isLoading || generateMutation.isPending || !canGenerate} className="w-full sm:w-auto">
              {generateMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              Refresh{generationCostLabel}
            </Button>
          )}
        </div>

        {selectedSuggestions.size > 0 && (
          <Dialog open={showBulkDialog} onOpenChange={setShowBulkDialog}>
            <DialogTrigger asChild>
              <Button variant="outline" className="w-full sm:w-auto">
                <Calendar className="w-4 h-4 mr-2" />
                Bulk Schedule ({selectedSuggestions.size})
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Bulk Schedule Posts</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Schedule {selectedSuggestions.size} posts with a fixed interval between them.
                </p>
                <div>
                  <Label>First post date and time</Label>
                  <Input
                    type="datetime-local"
                    min={new Date(Date.now() - new Date().getTimezoneOffset() * 60 * 1000).toISOString().slice(0, 16)}
                    value={bulkStartsAt}
                    onChange={(e) => setBulkStartsAt(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Interval (minutes)</Label>
                  <Input
                    type="number"
                    min="1"
                    value={bulkInterval}
                    onChange={(e) => setBulkInterval(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
                <Button
                  onClick={() => bulkMutation.mutate()}
                  disabled={
                    bulkMutation.isPending
                    || !bulkStartsAt
                    || !isBulkStartValid
                  }
                >
                  {bulkMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Schedule All
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="social-suggestion-focus">Optional focus for suggestions</Label>
        <Textarea
          id="social-suggestion-focus"
          value={suggestionPrompt}
          onChange={(event) => setSuggestionPrompt(event.target.value)}
          placeholder="e.g. Target Inverurie homeowners or focus on winter boiler servicing"
          maxLength={500}
          rows={2}
          aria-describedby="social-suggestion-focus-help"
        />
        <p id="social-suggestion-focus-help" className="text-xs text-muted-foreground">
          Target an area, service, audience, or theme. AI will still follow the business facts and privacy rules.
        </p>
      </div>

      {aiHelper?.enabled && generationCost > 0 && creditsRemaining !== null && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          AI credits left: <strong>{creditsRemaining.toLocaleString()}</strong>
          {" · "}Free trial left: {credits?.trialCreditsRemaining ?? 0}
          {" · "}Purchased left: {credits?.purchasedCreditsRemaining ?? 0}
          {" · "}Each generation costs {generationCost} credits
          {generationValueGbp !== null && ` (about ${GBP_FORMATTER.format(generationValueGbp)} at standard bundle pricing)`}
          , shared across its suggestions. Free trial credits aren't charged.
          {suggestionsResult?.credits.creditsUsed ? ` Last generation used ${suggestionsResult.credits.creditsUsed} credits.` : ""}
        </p>
      )}
      {aiHelper?.enabled && creditsRemaining !== null && creditsRemaining < generationCost && (
        <p className="text-sm text-destructive">
          You need {generationCost} AI credits to generate suggestions.{" "}
          <Link href="/billing" className="underline">Top up credits</Link>
        </p>
      )}
      {aiHelper && !aiHelper.enabled && (
        <p className="text-sm text-muted-foreground">{aiHelper.reason || "AI suggestions are unavailable."}</p>
      )}

      {isLoading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      ) : suggestionsError ? (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="font-medium">Could not load saved suggestions</p>
            <p className="text-sm text-muted-foreground mt-1">{getErrorMessage(suggestionsError)}</p>
            <Button variant="outline" className="mt-4" onClick={() => void refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : !suggestions ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Sparkles className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">Generate AI suggestions</p>
            <p className="text-sm mt-1">Click the button above to generate post ideas for your social media channels.</p>
          </CardContent>
        </Card>
      ) : suggestions.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <p className="font-medium">No suggestions generated</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {suggestions.map((suggestion: SocialSuggestion, index: number) => usedSuggestions.has(index) ? null : (
            <Card key={suggestion.id || index} className={selectedSuggestions.has(index) ? "ring-2 ring-primary" : ""}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    {getPlatformBadge(suggestion.platform)}
                    <Badge variant="outline" className="text-xs">{suggestion.entityType}</Badge>
                  </div>
                  <input
                    type="checkbox"
                    checked={selectedSuggestions.has(index)}
                    disabled={suggestion.platform === "instagram" && !suggestion.imageUrl}
                    aria-label={`Select ${getPlatformLabel(suggestion.platform)} suggestion for bulk scheduling`}
                    onChange={(e) => {
                      const next = new Set(selectedSuggestions);
                      e.target.checked ? next.add(index) : next.delete(index);
                      setSelectedSuggestions(next);
                    }}
                    className="w-4 h-4"
                  />
                </div>
                <p className="text-sm mb-3 whitespace-pre-line">{suggestion.content}</p>
                {suggestion.creditsUsed != null && suggestion.creditsUsed > 0 && (
                  <p className="text-xs text-muted-foreground mb-2">
                    AI credit share: {suggestion.creditsUsed.toFixed(2)} credits
                    {suggestion.creditValueGbp != null && ` · approx. ${GBP_FORMATTER.format(suggestion.creditValueGbp)} value`}
                  </p>
                )}
                {suggestion.platform === "instagram" && (
                  suggestion.imageUrl ? (
                    <div className="mb-3">
                      <PostImageThumbnail imageUrl={suggestion.imageUrl} />
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground mb-3">
                      Instagram requires a JPEG image. Use Edit &amp; Publish or Schedule to add one.
                    </p>
                  )
                )}
                <div className="flex gap-2">
                  <CreatePostDialog
                    onCreated={() => {
                      markUsed([index]);
                      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
                      queryClient.invalidateQueries({ queryKey: ["social-suggestions"] });
                    }}
                    initialSuggestionId={suggestion.id}
                    initialContent={suggestion.content}
                    initialPlatform={suggestion.platform}
                    initialImageUrl={suggestion.platform === "instagram" ? suggestion.imageUrl : undefined}
                    dialogTitle="Review and edit suggestion"
                    triggerButton={
                      <Button size="sm" variant="outline">
                        <Pencil className="w-3 h-3 mr-1" />
                        Edit &amp; Publish
                      </Button>
                    }
                  />
                  <CreatePostDialog
                    onCreated={() => {
                      markUsed([index]);
                      queryClient.invalidateQueries({ queryKey: ["social-posts"] });
                      queryClient.invalidateQueries({ queryKey: ["social-suggestions"] });
                    }}
                    initialSuggestionId={suggestion.id}
                    initialContent={suggestion.content}
                    initialPlatform={suggestion.platform}
                    initialImageUrl={suggestion.platform === "instagram" ? suggestion.imageUrl : undefined}
                    initialScheduled={true}
                    dialogTitle="Review and edit suggestion"
                    triggerButton={
                      <Button size="sm" variant="outline">
                        <Calendar className="w-3 h-3 mr-1" />
                        Schedule
                      </Button>
                    }
                  />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function AccountsTab() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: accounts, isLoading } = useQuery({
    queryKey: ["social-accounts"],
    queryFn: () => apiFetch("/admin/social/accounts"),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, field, value }: { id: string; field: string; value: boolean }) =>
      apiFetch(`/admin/social/accounts/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ [field]: value }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["social-accounts"] }),
  });

  const startFacebookOAuthMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/facebook/oauth/start", {
        method: "POST",
        body: JSON.stringify({ returnPath: "/admin/social?tab=accounts" }),
      }) as Promise<{ authUrl: string }>,
    onSuccess: (result) => {
      if (!result?.authUrl) {
        toast({ title: "Error", description: "Missing Facebook authorization URL", variant: "destructive" });
        return;
      }
      window.location.assign(result.authUrl);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const startInstagramOAuthMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/instagram/oauth/start", {
        method: "POST",
        body: JSON.stringify({ returnPath: "/admin/social?tab=accounts" }),
      }) as Promise<{ authUrl: string }>,
    onSuccess: (result) => {
      if (!result?.authUrl) {
        toast({ title: "Error", description: "Missing Instagram authorization URL", variant: "destructive" });
        return;
      }
      window.location.assign(result.authUrl);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const startXOAuthMutation = useMutation({
    mutationFn: (expectedHandle: string) =>
      apiFetch("/admin/social/x/oauth/start", {
        method: "POST",
        body: JSON.stringify({ returnPath: "/admin/social?tab=accounts", expectedHandle, authMode: "oauth1" }),
      }) as Promise<{ authUrl: string }>,
    onSuccess: (result) => {
      if (!result?.authUrl) {
        toast({ title: "Error", description: "Missing X authorization URL", variant: "destructive" });
        return;
      }
      window.location.assign(result.authUrl);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const startXOAuthWithExpectedHandle = () => {
    const raw = window.prompt("Enter the X handle you want to connect (example: @NEEcoheat)", "@NEEcoheat");
    if (raw === null) return;
    const expectedHandle = raw.trim();
    if (!expectedHandle) {
      toast({ title: "Handle required", description: "Enter the X handle to prevent connecting the wrong account.", variant: "destructive" });
      return;
    }
    startXOAuthMutation.mutate(expectedHandle);
  };

  const startGoogleBusinessOAuthMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/social/google-business/oauth/start", {
        method: "POST",
        body: JSON.stringify({ returnPath: "/admin/social?tab=accounts" }),
      }) as Promise<{ authUrl: string }>,
    onSuccess: (result) => {
      if (!result?.authUrl) {
        toast({ title: "Error", description: "Missing Google Business authorization URL", variant: "destructive" });
        return;
      }
      window.location.assign(result.authUrl);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (account: Record<string, string | boolean>) => {
      const accountId = String(account.id || "");
      const platform = String(account.platform || "");
      if (platform === "facebook") {
        return apiFetch(`/admin/social/facebook/oauth/accounts/${accountId}`, { method: "DELETE" });
      }
      if (platform === "x") {
        return apiFetch(`/admin/social/x/oauth/accounts/${accountId}`, { method: "DELETE" });
      }
      if (platform === "google_business") {
        return apiFetch(`/admin/social/google-business/oauth/accounts/${accountId}`, { method: "DELETE" });
      }
      if (platform === "instagram") {
        return apiFetch(`/admin/social/instagram/oauth/accounts/${accountId}`, { method: "DELETE" });
      }
      return apiFetch(`/admin/social/accounts/${accountId}`, { method: "DELETE" });
    },
    onSuccess: () => {
      toast({ title: "Account removed" });
      queryClient.invalidateQueries({ queryKey: ["social-accounts"] });
    },
  });

  const hasAccount = (platform: string) =>
    accounts?.some((account: { platform: string }) => account.platform === platform);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        {!isLoading && !hasAccount("x") && (
          <>
            <ConnectAccountDialog
              initialPlatform="x"
              triggerLabel="Connect X Manually (OAuth1)"
              onCreated={() => queryClient.invalidateQueries({ queryKey: ["social-accounts"] })}
            />
            <Button
              variant="default"
              onClick={startXOAuthWithExpectedHandle}
              disabled={startXOAuthMutation.isPending}
            >
              {startXOAuthMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ExternalLink className="w-4 h-4 mr-2" />}
              Connect X (Login)
            </Button>
          </>
        )}
        {!isLoading && !hasAccount("facebook") && (
          <Button
            variant="default"
            onClick={() => startFacebookOAuthMutation.mutate()}
            disabled={startFacebookOAuthMutation.isPending}
          >
            {startFacebookOAuthMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ExternalLink className="w-4 h-4 mr-2" />}
            Connect Facebook Page
          </Button>
        )}
        {!isLoading && !hasAccount("instagram") && (
          <Button
            variant="default"
            onClick={() => startInstagramOAuthMutation.mutate()}
            disabled={startInstagramOAuthMutation.isPending}
          >
            {startInstagramOAuthMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ExternalLink className="w-4 h-4 mr-2" />}
            Connect Instagram via Facebook
          </Button>
        )}
        {!isLoading && !hasAccount("google_business") && (
          <Button
            variant="default"
            onClick={() => startGoogleBusinessOAuthMutation.mutate()}
            disabled={startGoogleBusinessOAuthMutation.isPending}
          >
            {startGoogleBusinessOAuthMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ExternalLink className="w-4 h-4 mr-2" />}
            Connect Google Business
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      ) : !accounts || accounts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Share2 className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">No accounts connected</p>
            <p className="text-sm mt-1">Connect your social media accounts to start posting.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {accounts.map((account: Record<string, string | boolean>) => (
            <Card key={account.id as string}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {getPlatformBadge(account.platform as string)}
                    <div>
                      <p className="font-medium text-sm">{account.profile_name as string}</p>
                      {account.page_name && (
                        <p className="text-xs text-muted-foreground">{account.page_name as string}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted-foreground">Active</Label>
                      <Switch
                        checked={account.is_active as boolean}
                        onCheckedChange={(v) =>
                          toggleMutation.mutate({ id: account.id as string, field: "isActive", value: v })
                        }
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted-foreground">Auto-post</Label>
                      <Switch
                        checked={account.auto_post as boolean}
                        onCheckedChange={(v) =>
                          toggleMutation.mutate({ id: account.id as string, field: "autoPost", value: v })
                        }
                      />
                    </div>
                    <EditAccountDialog
                      account={account}
                      onUpdated={() => queryClient.invalidateQueries({ queryKey: ["social-accounts"] })}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deleteMutation.mutate(account)}
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminSocial() {
  const { hasFeature } = usePlanFeatures();
  const { toast } = useToast();
  const {
    data: socialContext,
    error: socialContextError,
    isLoading: socialContextLoading,
  } = useQuery<SocialContextResponse>({
    queryKey: ["social-context"],
    queryFn: () => apiFetch("/admin/social/context"),
  });

  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("tab") || "posts";
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthStatuses = [
      { key: "facebook_oauth", label: "Facebook" },
      { key: "instagram_oauth", label: "Instagram" },
      { key: "x_oauth", label: "X" },
      { key: "google_business_oauth", label: "Google Business" },
    ] as const;

    const handled = oauthStatuses.find((item) => params.get(item.key));
    if (!handled) return;

    const status = params.get(handled.key);
    const message = params.get("message");
    const connectedCount = params.get("connected");
    if (status === "success") {
      toast({
        title: `${handled.label} connected`,
        description: connectedCount ? `Connected ${connectedCount} account(s).` : `${handled.label} connected successfully.`,
      });
      setActiveTab("accounts");
    } else {
      toast({
        title: `${handled.label} connection failed`,
        description: message || "Please try again.",
        variant: "destructive",
      });
      setActiveTab("accounts");
    }

    for (const item of oauthStatuses) {
      params.delete(item.key);
    }
    params.delete("message");
    params.delete("connected");
    params.delete("expected_x_handle");
    const nextQuery = params.toString();
    const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`;
    window.history.replaceState({}, "", nextUrl);
  }, [toast]);

  if (!hasFeature("social_media")) {
    return <UpgradePrompt feature="social_media" />;
  }

  const socialContextErrorMessage = getErrorMessage(socialContextError);
  const isMissingPlatformSocialScope = socialContextErrorMessage.includes("social_marketing_tenant_id");

  if (!socialContextLoading && isMissingPlatformSocialScope) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Social Media</h1>
          <p className="text-muted-foreground mt-1">Manage and schedule your social media posts</p>
        </div>

        <Card>
          <CardContent className="py-8 space-y-3">
            <p className="text-sm font-medium">Superadmin social marketing tenant is not configured.</p>
            <p className="text-sm text-muted-foreground">
              Set social_marketing_tenant_id in Platform Settings to enable TWD marketing posting.
            </p>
            <div>
              <Button asChild>
                <Link href="/platform/settings">Open Platform Settings</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Social Media</h1>
          <p className="text-muted-foreground mt-1">Manage and schedule your social media posts</p>
          {socialContext?.scope === "platform_marketing" && (
            <p className="text-xs font-medium text-blue-700 mt-2">Platform Marketing Mode (TWD)</p>
          )}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-3 sm:inline-flex sm:w-auto">
          <TabsTrigger value="posts">Posts</TabsTrigger>
          <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
          <TabsTrigger value="accounts">Accounts</TabsTrigger>
        </TabsList>

        <TabsContent value="posts">
          <PostsTab isPlatformMarketing={socialContext?.scope === "platform_marketing"} />
        </TabsContent>

        <TabsContent value="suggestions">
          <SuggestionsTab aiHelper={socialContext?.aiHelper} />
        </TabsContent>

        <TabsContent value="accounts">
          <AccountsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
