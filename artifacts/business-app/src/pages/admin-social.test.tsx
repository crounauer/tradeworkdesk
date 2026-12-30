import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  imageUrl: "",
  accounts: [] as Array<Record<string, string | boolean>>,
  accountsError: null as Error | null,
  aiHelper: {
    enabled: true,
    reason: null,
    creditsRemaining: 90,
    trialCreditsRemaining: 70,
    purchasedCreditsRemaining: 20,
    bundleSize: 2500,
    bundlePrice: 25,
    generationCost: 10,
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data: queryKey[0] === "social-suggestions"
      ? {
        suggestions: [
          { id: "suggestion-1", platform: "instagram", content: "Instagram suggestion", entityType: "article", imageUrl: state.imageUrl, creditsUsed: 5, creditValueGbp: 0.05 },
          { id: "suggestion-2", platform: "facebook", content: "Facebook suggestion", entityType: "article", creditsUsed: 5, creditValueGbp: 0.05 },
        ],
        credits: { ...state.aiHelper, creditsUsed: 10 },
      }
      : queryKey[0] === "social-accounts"
        ? state.accounts
        : queryKey[0] === "social-context"
          ? { scope: "tenant_business", aiHelper: state.aiHelper, websitePromotion: { enabled: false, disabledMessage: null } }
          : undefined,
    isLoading: false,
    isError: queryKey[0] === "social-accounts" && state.accountsError !== null,
    error: queryKey[0] === "social-accounts" ? state.accountsError : null,
    refetch: vi.fn(),
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => true }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import AdminSocial from "./admin-social";

describe("Instagram suggestions", () => {
  afterEach(() => {
    state.imageUrl = "";
    state.accounts = [];
    state.accountsError = null;
    state.aiHelper = {
      enabled: true,
      reason: null,
      creditsRemaining: 90,
      trialCreditsRemaining: 70,
      purchasedCreditsRemaining: 20,
      bundleSize: 2500,
      bundlePrice: 25,
      generationCost: 10,
    };
    vi.unstubAllGlobals();
  });

  it("opens the composer and prevents bulk scheduling when an image is missing", () => {
    vi.stubGlobal("window", { location: { search: "?tab=suggestions" } });
    const html = renderToStaticMarkup(<AdminSocial />);
    const instagramCheckbox = html.match(/<input[^>]*aria-label="Select Instagram suggestion for bulk scheduling"[^>]*>/)?.[0];
    const facebookCheckbox = html.match(/<input[^>]*aria-label="Select Facebook suggestion for bulk scheduling"[^>]*>/)?.[0];
    const buttons: string[] = html.match(/<button\b[^>]*>.*?<\/button>/gs) || [];
    const editPublishButtons = buttons.filter((button) => button.includes("Edit &amp; Publish"));

    expect(instagramCheckbox).toContain("disabled");
    expect(facebookCheckbox).toBeDefined();
    expect(facebookCheckbox).not.toContain("disabled");
    expect(html).toContain("Instagram requires a JPEG image. Use Edit &amp; Publish or Schedule to add one.");
    expect(editPublishButtons).toHaveLength(2);
    expect(editPublishButtons.every((button) => button.includes('aria-haspopup="dialog"'))).toBe(true);
    expect(html).toContain("Free trial left: 70");
    expect(html).toContain("Purchased left: 20");
    expect(html).toContain("AI credit share: 5.00 credits");
    expect(html).toContain("approx. £0.05 value");
    expect(html).toContain("about £0.10 at standard bundle pricing");
    expect(html).toContain("Last generation used 10 credits.");
    expect(html).toContain("Optional focus for suggestions");
    expect(html).toContain("Target Inverurie homeowners or focus on winter boiler servicing");
  });

  it("shows a suggested image and allows bulk selection", () => {
    state.imageUrl = "https://images.example/photo.jpg";
    vi.stubGlobal("window", { location: { search: "?tab=suggestions" } });
    const html = renderToStaticMarkup(<AdminSocial />);
    const checkbox = html.match(/<input[^>]*aria-label="Select Instagram suggestion for bulk scheduling"[^>]*>/)?.[0];

    expect(checkbox).toBeDefined();
    expect(checkbox).not.toContain("disabled");
    expect(html).toContain("https://images.example/photo.jpg");
  });

  it("disables generation and links to billing when the balance is below the batch cost", () => {
    state.aiHelper = {
      enabled: true,
      reason: null,
      creditsRemaining: 5,
      trialCreditsRemaining: 0,
      purchasedCreditsRemaining: 5,
      bundleSize: 2500,
      bundlePrice: 25,
      generationCost: 10,
    };
    vi.stubGlobal("window", { location: { search: "?tab=suggestions" } });
    vi.stubGlobal("location", { pathname: "/admin/social" });

    const html = renderToStaticMarkup(<AdminSocial />);
    const generateButton = (html.match(/<button\b[^>]*>.*?Generate Suggestions \(10 credits\).*?<\/button>/s) || [])[0];

    expect(generateButton).toContain("disabled");
    expect(html).toContain("Top up credits");
  });
});

describe("social account connections", () => {
  afterEach(() => {
    state.accounts = [];
    state.accountsError = null;
    vi.unstubAllGlobals();
  });

  it("only offers connection actions for platforms without a connected account", () => {
    state.accounts = [
      { id: "instagram-1", platform: "instagram", profile_name: "Business Instagram", is_active: true, auto_post: false },
      { id: "facebook-1", platform: "facebook", profile_name: "Business Page", is_active: true, auto_post: false },
      { id: "x-1", platform: "x", profile_name: "@business", is_active: true, auto_post: false },
    ];
    vi.stubGlobal("window", { location: { search: "?tab=accounts" } });

    const html = renderToStaticMarkup(<AdminSocial />);

    expect(html).not.toContain("Connect another");
    expect(html).not.toContain("Connect X");
    expect(html).not.toContain("Connect Facebook Page");
    expect(html).not.toContain("Connect Instagram");
    expect(html).toContain("Connect Google Business");
    expect(html).toContain("Automatic posting isn&#x27;t implemented yet.");
    expect(html).toContain("Posts you schedule still publish at their scheduled time when Active is on.");
  });

  it("offers one connection flow per platform when no accounts are connected", () => {
    vi.stubGlobal("window", { location: { search: "?tab=accounts" } });

    const html = renderToStaticMarkup(<AdminSocial />);

    expect(html).toContain("Connect X (Login)");
    expect(html).not.toContain("Connect X Manually (OAuth1)");
    expect(html).toContain("Connect Facebook Page");
    expect(html).toContain("Connect Instagram via Facebook");
    expect(html).toContain("Connect Google Business");
    expect(html).not.toContain("Connect another");
  });

  it("shows a retryable error instead of treating account loading failures as empty", () => {
    state.accountsError = new Error("Platform social accounts are unavailable");
    vi.stubGlobal("window", { location: { search: "?tab=accounts" } });

    const html = renderToStaticMarkup(<AdminSocial />);

    expect(html).toContain("Could not load social accounts");
    expect(html).toContain("Platform social accounts are unavailable");
    expect(html).toContain("Retry");
    expect(html).not.toContain("No accounts connected");
    expect(html).not.toContain("Connect X (Login)");
  });
});
