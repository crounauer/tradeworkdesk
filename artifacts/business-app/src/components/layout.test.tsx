import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ location: "/" }));
vi.mock("wouter", () => ({
  useLocation: () => [state.location, vi.fn()],
  useSearch: () => "",
  Link: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ profile: { role: "admin", full_name: "Admin" }, signOut: vi.fn() }) }));
vi.mock("@/hooks/use-plan-features", () => ({ usePlanFeatures: () => ({ hasFeature: () => true, hasAddon: () => true }) }));
vi.mock("@/hooks/use-init-data", () => ({ useInitData: () => ({ data: null }) }));
vi.mock("@/hooks/use-company-settings", () => ({ useCompanySettings: () => ({ data: null }) }));
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ isOnline: true, pendingMutations: 0 }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: 0 }),
  useQueryClient: () => ({ clear: vi.fn(), invalidateQueries: vi.fn() }),
}));
vi.mock("./offline-indicator", () => ({ OfflineBanner: () => null }));

import { Layout } from "./layout";

describe("workspace layout", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["/website", "/reporting", "/admin/company-settings", "/customers"])(
    "uses the available content width on %s",
    (location) => {
      state.location = location;
      vi.stubGlobal("localStorage", { getItem: () => null });
      const html = renderToStaticMarkup(<Layout><span data-testid="page-content" /></Layout>);
      const wrapper = html.match(/<div class="([^"]*)"><span data-testid="page-content"><\/span><\/div>/);
      expect(wrapper).not.toBeNull();
      expect(wrapper![1].split(" ")).toContain("w-full");
      expect(wrapper![1]).not.toMatch(/max-w-(?!full|none)/);
      expect(wrapper![1]).toContain("min-w-0");
    },
  );
});
