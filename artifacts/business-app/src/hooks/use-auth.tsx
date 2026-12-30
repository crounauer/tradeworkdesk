import { createContext, useContext, useEffect, useState, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { User, Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { initDataQueryOptions, useInitData } from "./use-init-data";
import { fetchWithTimeout } from "@/lib/fetch-with-timeout";
import { clearOfflineCopies } from "@/lib/offline-db";

type Profile = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  phone?: string | null;
  tenant_id?: string | null;
};

type AuthContextType = {
  session: Session | null;
  user: User | null;
  profile: Profile | null | undefined;
  isLoading: boolean;
  profileReady: boolean;
  mfaPending: boolean;
  completeMfaVerification: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function setAdminSessionCookie(active: boolean) {
  if (typeof document === "undefined") return;

  const isProdDomain = window.location.hostname.endsWith("tradeworkdesk.co.uk");
  const domainPart = isProdDomain ? "; domain=.tradeworkdesk.co.uk" : "";
  const securePart = window.location.protocol === "https:" ? "; secure" : "";

  if (active) {
    document.cookie = `twd_admin_session=1; path=/; max-age=28800; samesite=lax${securePart}${domainPart}`;
  } else {
    document.cookie = `twd_admin_session=; path=/; max-age=0; samesite=lax${securePart}${domainPart}`;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

function prefetchCriticalData(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.prefetchQuery(initDataQueryOptions);

  queryClient.prefetchQuery({
    queryKey: ["homepage"],
    queryFn: async ({ signal }) => {
      const res = await fetchWithTimeout("/api/homepage", { signal });
      if (!res.ok) throw new Error(`homepage failed: ${res.status}`);
      return res.json();
    },
    staleTime: 60_000,
    retry: false,
  });
}

function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mfaPending, setMfaPending] = useState(false);
  const queryClient = useQueryClient();
  const hasPrefetched = useRef(false);
  const hasAppliedInvite = useRef(false);
  const lastUserId = useRef<string | null>(null);

  const completeMfaVerification = async () => {
    const { data, error } = await supabase.auth.refreshSession();
    if (error) throw error;

    setSession(data.session);
    setUser(data.session?.user ?? null);
    setMfaPending(false);
    hasPrefetched.current = false;
    queryClient.removeQueries({ queryKey: ["me-init"] });
    queryClient.removeQueries({ queryKey: ["homepage"] });
    await queryClient.prefetchQuery({ ...initDataQueryOptions, staleTime: 0 });
    prefetchCriticalData(queryClient);
    hasPrefetched.current = true;
  };

  // The invite code travels with the confirmation link (emailRedirectTo) so it
  // survives even if the user clicks "Confirm your email" on a different
  // device/browser than where they signed up. Falls back to localStorage for
  // the same-tab, no-confirmation-required path.
  const applyPendingInviteIfAny = (accessToken: string) => {
    if (hasAppliedInvite.current) return;
    const urlCode = new URLSearchParams(window.location.search).get("code");
    const pendingCode = urlCode || localStorage.getItem("pending_invite_code");
    if (!pendingCode) return;
    hasAppliedInvite.current = true;
    localStorage.removeItem("pending_invite_code");
    fetch("/api/auth/use-invite", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ code: pendingCode }),
    }).catch(() => {});
  };

  const checkMfaStatus = async () => {
    try {
      const result = await withTimeout(
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        5000
      );
      if (result && result.data) {
        const { data: aalData } = result;
        if (aalData.nextLevel === "aal2" && aalData.currentLevel === "aal1") {
          setMfaPending(true);
        } else {
          setMfaPending(false);
        }
      }
    } catch {
      setMfaPending(false);
    }
  };

  useEffect(() => {
    const sessionTimeout = setTimeout(() => {
      setIsLoading(false);
    }, 5000);

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "TOKEN_REFRESHED") return;
      if (session) {
        // Another tab can switch account. Reload so nothing loaded for the previous one stays on screen.
        if (lastUserId.current && lastUserId.current !== session.user.id) {
          window.location.reload();
          return;
        }
        lastUserId.current = session.user.id;
      }
      if (event === "INITIAL_SESSION") {
        clearTimeout(sessionTimeout);
        setSession(session);
        setUser(session?.user ?? null);
        setAdminSessionCookie(!!session);
        if (session && !hasPrefetched.current) {
          hasPrefetched.current = true;
          prefetchCriticalData(queryClient);
        }
        setIsLoading(false);
        if (session) checkMfaStatus();
        // Handles the email-confirmation redirect landing here as an
        // INITIAL_SESSION rather than a SIGNED_IN event.
        if (session?.access_token) applyPendingInviteIfAny(session.access_token);
        return;
      }

      // Prevent redundant state updates
      setSession(prev => {
        if (prev?.access_token === session?.access_token) return prev;
        return session;
      });

      setUser(prev => {
        if (prev?.id === session?.user?.id) return prev;
        return session?.user ?? null;
      });

      if (event === "SIGNED_OUT") {
        setAdminSessionCookie(false);
        hasPrefetched.current = false;
        // queryClient.clear(); // disabled - causing refetch loop
        setMfaPending(false);
        return;
      }

      if (event === "SIGNED_IN") {
        setAdminSessionCookie(true);
        queryClient.removeQueries({ queryKey: ["me-init"] });
        queryClient.removeQueries({ queryKey: ["homepage"] });
        hasPrefetched.current = false;
        prefetchCriticalData(queryClient);
        hasPrefetched.current = true;
      }

      if (session) {
        checkMfaStatus();
      } else {
        setMfaPending(false);
      }

      if (event === "SIGNED_IN" && session?.access_token) {
        applyPendingInviteIfAny(session.access_token);
      }
    });

    return () => {
      clearTimeout(sessionTimeout);
      subscription.unsubscribe();
    };
  }, [queryClient]);

  const { data: initData, isLoading: profileLoading } = useInitData();
  const profile = initData?.profile as Profile | null | undefined;
  const profileReady = !session || !profileLoading;

  const signOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      console.error("[auth] Sign out failed", error);
      window.alert("Sign out could not be completed. Please try again.");
      return;
    }

    await withTimeout(clearOfflineCopies(), 2000).catch((error) => console.error("[auth] Could not clear offline copies", error));
    setAdminSessionCookie(false);
    localStorage.removeItem("superadmin_readonly_tenant_id");
    localStorage.removeItem("superadmin_community_tenant_id");
    localStorage.removeItem("superadmin_platform_community_tenant_id");

    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("sb-")) {
        localStorage.removeItem(key);
      }
    }

    setSession(null);
    setUser(null);
    setMfaPending(false);
    hasPrefetched.current = false;
    queryClient.removeQueries({ queryKey: ["me-init"] });
    queryClient.removeQueries({ queryKey: ["homepage"] });
    window.location.href = "/";
  };

  return (
    <AuthContext.Provider value={{
      session,
      user,
      profile,
      isLoading,
      profileReady,
      mfaPending,
      completeMfaVerification,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export { AuthProvider, useAuth };
