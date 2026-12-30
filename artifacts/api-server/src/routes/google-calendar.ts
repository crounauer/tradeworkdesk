import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { decryptToken, encryptToken } from "../lib/accounting/crypto";
import { supabaseAdmin } from "../lib/supabase";
import {
  disconnectGoogleCalendar,
  exchangeGoogleCalendarCode,
  googleCalendarAccountEmail,
  googleCalendarCredentials,
  googleCalendarScope,
  isGoogleCalendarPlatformConfigured,
  loadGoogleCalendarConnection,
  syncAllGoogleCalendarJobs,
} from "../lib/google-calendar";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";

const router: IRouter = Router();
const admin = [requireAuth, requireTenant, requireRole("admin")];

function hashState(state: string): string {
  return crypto.createHash("sha256").update(state).digest("hex");
}

router.get("/google/callback", async (req, res) => {
  let origin: string;
  try {
    origin = googleCalendarCredentialsOrigin();
  } catch {
    res.status(503).send("Google Calendar integration is not configured.");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (code.length > 4000 || state.length > 200 || error.length > 200) {
    res.status(400).send("Invalid Google response.");
    return;
  }
  let oauthError = error;
  if (!oauthError) {
    try {
      if (!code || !state) throw new Error("Google did not return a valid authorization response.");
      const { data: oauthState, error: stateError } = await supabaseAdmin.from("google_calendar_oauth_states")
        .select("tenant_id, user_id, verifier")
        .eq("state_hash", hashState(state))
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      if (stateError) throw new Error(`Could not load OAuth state: ${stateError.message}`);
      if (!oauthState) throw new Error("Google connection expired or is invalid. Start again.");
      const exchanged = await exchangeGoogleCalendarCode(
        String(oauthState.tenant_id),
        code,
        decryptToken(String(oauthState.verifier)),
      );
      const email = await googleCalendarAccountEmail(exchanged.accessToken);
      const { data: saved, error: saveError } = await supabaseAdmin.rpc("complete_google_calendar_connection", {
        p_state_hash: hashState(state),
        p_tenant_id: oauthState.tenant_id,
        p_user_id: oauthState.user_id,
        p_refresh_token: exchanged.refreshToken,
        p_connected_email: email,
      });
      if (saveError) throw new Error(`Could not save Google connection: ${saveError.message}`);
      if (!saved) throw new Error("Google connection expired or was already completed. Start again.");
      void syncAllGoogleCalendarJobs(String(oauthState.tenant_id)).catch((syncError) => {
        console.error("[google-calendar] Initial reconciliation failed:", syncError);
      });
    } catch (completionError) {
      console.error("[google-calendar] Callback completion failed:", completionError);
      oauthError = completionError instanceof Error ? completionError.message : "Could not complete Google Calendar connection.";
    }
  }
  const message = JSON.stringify({
    type: "google-calendar-oauth",
    code: oauthError ? "" : code,
    state,
    error: oauthError,
    completed: !oauthError,
  }).replace(/</g, "\\u003c");
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "unsafe-none",
  }).type("html").send(
    `<!doctype html><title>Google Calendar connection</title><p>${oauthError ? "Google Calendar was not connected. Return to TradeWorkDesk for details." : "Google Calendar connected successfully. You can return to TradeWorkDesk."}</p><script>(function(){var result=${message};try{localStorage.setItem("tradeworkdesk-google-calendar-oauth",JSON.stringify({...result,receivedAt:Date.now()}))}catch(e){}if(window.opener){try{window.opener.postMessage(result,${JSON.stringify(origin)})}catch(e){}}setTimeout(function(){window.close()},500)})()</script>`,
  );
});

function googleCalendarCredentialsOrigin(): string {
  const configured = process.env.APP_URL || "https://www.tradeworkdesk.co.uk";
  return new URL(configured).origin;
}

router.get("/admin/google-calendar/status", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const { data: settings, error: settingsError } = await supabaseAdmin.from("company_settings")
      .select("google_calendar_enabled")
      .eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle();
    if (settingsError) throw new Error(`Could not load calendar settings: ${settingsError.message}`);
    const connection = await loadGoogleCalendarConnection(req.tenantId!);
    const { count, error: countError } = await supabaseAdmin.from("google_calendar_events")
      .select("id", { count: "exact", head: true }).eq("tenant_id", req.tenantId!);
    if (countError) throw new Error(`Could not count synchronized events: ${countError.message}`);
    res.set("Cache-Control", "private, no-store").json({
      enabled: Boolean(settings?.google_calendar_enabled),
      credentials_configured: isGoogleCalendarPlatformConfigured(),
      connected: Boolean(connection),
      connected_email: connection?.connected_email || null,
      connected_at: connection?.connected_at || null,
      calendar_id: connection?.calendar_id || null,
      last_sync_at: connection?.last_sync_at || null,
      last_error: connection?.last_error || null,
      event_count: count || 0,
    });
  } catch (error) {
    console.error("[google-calendar] Status failed:", error);
    res.status(500).json({ error: "Could not load Google Calendar status." });
  }
});

router.post("/admin/google-calendar/connect", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const credentials = await googleCalendarCredentials(req.tenantId!);
    const { error: cleanupError } = await supabaseAdmin.from("google_calendar_oauth_states")
      .delete().lt("expires_at", new Date().toISOString());
    if (cleanupError) throw new Error(`Could not remove expired OAuth states: ${cleanupError.message}`);
    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const { error } = await supabaseAdmin.from("google_calendar_oauth_states").insert({
      state_hash: hashState(state),
      tenant_id: req.tenantId,
      user_id: req.userId,
      verifier: encryptToken(verifier),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (error) throw new Error(`Could not create OAuth state: ${error.message}`);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: credentials.redirectUri,
      response_type: "code",
      scope: googleCalendarScope(),
      access_type: "offline",
      include_granted_scopes: "true",
      prompt: "consent",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    res.set("Cache-Control", "no-store").json({ url: url.toString(), origin: credentials.origin });
  } catch (error) {
    console.error("[google-calendar] OAuth start failed:", error);
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not start Google Calendar connection." });
  }
});

router.post("/admin/google-calendar/complete", ...admin, async (req: AuthenticatedRequest, res) => {
  const { state, code } = req.body as { state?: unknown; code?: unknown };
  if (
    typeof state !== "string" || !state || state.length > 200
    || typeof code !== "string" || !code || code.length > 4000
  ) {
    res.status(400).json({ error: "Invalid Google connection response." });
    return;
  }
  try {
    const { data, error } = await supabaseAdmin.from("google_calendar_oauth_states")
      .select("verifier")
      .eq("state_hash", hashState(state))
      .eq("tenant_id", req.tenantId!)
      .eq("user_id", req.userId!)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) throw new Error(`Could not load OAuth state: ${error.message}`);
    if (!data) {
      res.status(400).json({ error: "Google connection expired or is invalid. Start again." });
      return;
    }
    const exchanged = await exchangeGoogleCalendarCode(
      req.tenantId!,
      code,
      decryptToken(String(data.verifier)),
    );
    const email = await googleCalendarAccountEmail(exchanged.accessToken);
    const { data: saved, error: saveError } = await supabaseAdmin.rpc("complete_google_calendar_connection", {
      p_state_hash: hashState(state),
      p_tenant_id: req.tenantId,
      p_user_id: req.userId,
      p_refresh_token: exchanged.refreshToken,
      p_connected_email: email,
    });
    if (saveError) throw new Error(`Could not save Google connection: ${saveError.message}`);
    if (!saved) {
      res.status(400).json({ error: "Google connection expired or was cancelled. Start again." });
      return;
    }
    res.json({ connected: true, connected_email: email });
    void syncAllGoogleCalendarJobs(req.tenantId!).catch((syncError) => {
      console.error("[google-calendar] Initial reconciliation failed:", syncError);
    });
  } catch (error) {
    console.error("[google-calendar] OAuth completion failed:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not complete Google Calendar connection." });
  }
});

router.post("/admin/google-calendar/sync", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const connection = await loadGoogleCalendarConnection(req.tenantId!);
    if (!connection) {
      res.status(409).json({ error: "Connect Google Calendar before synchronizing." });
      return;
    }
    const synced = await syncAllGoogleCalendarJobs(req.tenantId!);
    res.json({ synced });
  } catch (error) {
    console.error("[google-calendar] Manual sync failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Google Calendar synchronization failed." });
  }
});

router.delete("/admin/google-calendar", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    await disconnectGoogleCalendar(req.tenantId!);
    res.status(204).end();
  } catch (error) {
    console.error("[google-calendar] Disconnect failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not disconnect Google Calendar." });
  }
});

export default router;
