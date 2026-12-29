import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ imageUrl: "" }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data: queryKey[0] === "social-suggestions"
      ? [
        { platform: "instagram", content: "Instagram suggestion", entityType: "article", imageUrl: state.imageUrl },
        { platform: "facebook", content: "Facebook suggestion", entityType: "article" },
      ]
      : undefined,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => true }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import AdminSocial from "./admin-social";

describe("Instagram suggestions", () => {
  afterEach(() => {
    state.imageUrl = "";
    vi.unstubAllGlobals();
  });

  it("opens the composer and prevents bulk scheduling when an image is missing", () => {
    vi.stubGlobal("window", { location: { search: "?tab=suggestions" } });
    const html = renderToStaticMarkup(<AdminSocial />);
    const instagramCheckbox = html.match(/<input[^>]*aria-label="Select Instagram suggestion for bulk scheduling"[^>]*>/)?.[0];
    const facebookCheckbox = html.match(/<input[^>]*aria-label="Select Facebook suggestion for bulk scheduling"[^>]*>/)?.[0];
    const buttons: string[] = html.match(/<button\b[^>]*>.*?<\/button>/gs) || [];
    const postButtons = buttons
      .filter((button) => button.includes("Post Now"));

    expect(instagramCheckbox).toContain("disabled");
    expect(facebookCheckbox).toBeDefined();
    expect(facebookCheckbox).not.toContain("disabled");
    expect(html).toContain("Instagram requires a JPEG image. Use Post Now or Schedule to add one.");
    expect(postButtons).toHaveLength(2);
    expect(postButtons[0]).toContain('aria-haspopup="dialog"');
    expect(postButtons[1]).not.toContain('aria-haspopup="dialog"');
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
});
