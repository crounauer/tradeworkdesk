import { DeskMark } from "@/components/connected-desk"
import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Flame, CheckCircle2, AlertCircle, Building2, ArrowLeft, ArrowRight, Check, Eye, EyeOff } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { trackMarketingEvent } from "@/lib/marketing-analytics";

function getCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("code") ?? "";
}

function getBetaCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("beta") ?? "";
}

function getEmailFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("email") ?? "";
}

type ValidateResult = { valid: boolean; role: string } | null;
type RegisterMode = "invite" | "company";

interface PublicPlan {
  id: string;
  name: string;
  description: string | null;
  monthly_price: number;
  annual_price: number;
  per_user_price: number | null;
  max_users?: number;
  sort_order?: number;
  is_active?: boolean;
}

export default function Register() {
  type FieldKey = "inviteCode" | "fullName" | "email" | "password" | "confirmPassword";

  const [mode, setMode] = useState<RegisterMode>(() => getCodeFromUrl() ? "invite" : "company");
  const [step, setStep] = useState(1);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(getEmailFromUrl);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState(getCodeFromUrl);
  const [validating, setValidating] = useState(false);
  const [codeResult, setCodeResult] = useState<ValidateResult>(null);
  const [codeError, setCodeError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState("");
  const product = "bundle";

  const betaCode = getBetaCodeFromUrl().trim().toUpperCase();
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});

  const { toast } = useToast();
  const [, navigate] = useLocation();

  const setFieldError = (field: FieldKey, message: string) => {
    setFieldErrors((prev) => ({ ...prev, [field]: message }));
  };

  const clearFieldError = (field: FieldKey) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const showMissingFieldsToast = (fields: string[]) => {
    trackMarketingEvent("registration_validation_failed", {
      registration_type: mode,
      step,
      missing_fields: fields.join(","),
    });
    toast({
      title: "Please complete required fields",
      description: fields.join(", "),
      variant: "destructive",
    });
  };

  const { data: trialInfo } = useQuery({
    queryKey: ["trial-info"],
    queryFn: async () => {
      const res = await fetch("/api/platform/trial-info");
      if (!res.ok) return { trial_duration_days: 30 };
      return res.json();
    },
  });
  const trialDays = trialInfo?.trial_duration_days || 30;

  const { data: publicPlans = [], isLoading: plansLoading, isError: plansError } = useQuery<PublicPlan[]>({
    queryKey: ["public-plans"],
    queryFn: async () => {
      const res = await fetch("/api/platform/plans/public");
      if (!res.ok) throw new Error("Unable to load pricing");
      return res.json();
    },
    enabled: mode === "company",
    staleTime: 60_000,
  });

  useEffect(() => {
    const initial = getCodeFromUrl();
    if (initial) validateCode(initial);
  }, []);

  useEffect(() => {
    trackMarketingEvent("registration_started", {
      registration_type: mode,
      has_invite_code: Boolean(code),
      has_beta_code: Boolean(betaCode),
    });
  }, [mode]);

  async function validateCode(c: string) {
    const trimmed = c.trim().toUpperCase();
    if (!trimmed) { setCodeResult(null); setCodeError(""); return; }
    setValidating(true);
    setCodeError("");
    setCodeResult(null);
    try {
      const res = await fetch("/api/auth/validate-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) { setCodeError(data.error ?? "Invalid code"); }
      else setCodeResult(data);
    } catch {
      setCodeError("Could not validate code.");
    } finally {
      setValidating(false);
    }
  }

  async function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    const missing: string[] = [];
    if (!code.trim()) {
      missing.push("Invite Code");
      setFieldError("inviteCode", "Invite code is required.");
    }
    if (!fullName.trim()) {
      missing.push("Full Name");
      setFieldError("fullName", "Full name is required.");
    }
    if (!email.trim()) {
      missing.push("Email Address");
      setFieldError("email", "Email address is required.");
    }
    if (!password) {
      missing.push("Password");
      setFieldError("password", "Password is required.");
    }
    if (!confirmPassword) {
      missing.push("Confirm Password");
      setFieldError("confirmPassword", "Please confirm your password.");
    }
    if (missing.length > 0) {
      showMissingFieldsToast(missing);
      return;
    }

    if (!codeResult?.valid) {
      trackMarketingEvent("registration_validation_failed", { registration_type: "invite", reason: "invalid_invite_code" });
      toast({ title: "Valid invite code required", variant: "destructive" });
      return;
    }
    if (password !== confirmPassword) {
      trackMarketingEvent("registration_validation_failed", { registration_type: "invite", reason: "password_mismatch" });
      setFieldError("confirmPassword", "Enter the same password in both fields.");
      toast({ title: "Passwords do not match", variant: "destructive" });
      return;
    }
    if (password.length < 8) {
      trackMarketingEvent("registration_validation_failed", { registration_type: "invite", reason: "password_too_short" });
      setFieldError("password", "Use at least 8 characters.");
      toast({ title: "Password must be at least 8 characters", variant: "destructive" });
      return;
    }

    setLoading(true);
    trackMarketingEvent("invite_registration_submitted");
    try {
      const trimmedCode = code.trim().toUpperCase();
      const { data: authData, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          // Keeps the invite code attached even if the confirmation link is
          // opened on a different device/browser than the signup happened on.
          emailRedirectTo: `${window.location.origin}/register?code=${trimmedCode}`,
        },
      });

      if (signUpError) throw signUpError;

      const session = authData.session;

      if (session) {
        const inviteRes = await fetch("/api/auth/use-invite", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ code: trimmedCode }),
        });
        if (!inviteRes.ok) {
          const err = await inviteRes.json();
          throw new Error(err.error ?? "Failed to apply invite code");
        }
        toast({ title: "Welcome to TradeWorkDesk!", description: "Your account is ready." });
        trackMarketingEvent("invite_registration_completed");
        navigate("/");
      } else {
        localStorage.setItem("pending_invite_code", trimmedCode);
        trackMarketingEvent("invite_registration_completed", { email_confirmation_required: true });
        setDone(true);
      }
    } catch (err) {
      trackMarketingEvent("invite_registration_failed");
      toast({ title: "Registration failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  async function handleCompanySubmit(e: React.FormEvent) {
    e.preventDefault();
    const missing: string[] = [];
    if (!fullName.trim()) {
      missing.push("Your Full Name");
      setFieldError("fullName", "Full name is required.");
    }
    if (!email.trim()) {
      missing.push("Email Address");
      setFieldError("email", "Email address is required.");
    }
    if (!password) {
      missing.push("Password");
      setFieldError("password", "Password is required.");
    }
    if (!confirmPassword) {
      missing.push("Confirm Password");
      setFieldError("confirmPassword", "Please confirm your password.");
    }
    if (missing.length > 0) {
      showMissingFieldsToast(missing);
      return;
    }

    const effectiveCompanyName = companyName || fullName;
    if (!effectiveCompanyName) { toast({ title: "Company name is required", variant: "destructive" }); return; }
    if (password !== confirmPassword) {
      trackMarketingEvent("registration_validation_failed", { registration_type: "trial", reason: "password_mismatch" });
      setFieldError("confirmPassword", "Enter the same password in both fields.");
      toast({ title: "Passwords do not match", variant: "destructive" });
      return;
    }
    if (password.length < 8) {
      trackMarketingEvent("registration_validation_failed", { registration_type: "trial", reason: "password_too_short" });
      setFieldError("password", "Use at least 8 characters.");
      toast({ title: "Password must be at least 8 characters", variant: "destructive" });
      return;
    }

    setLoading(true);
    trackMarketingEvent("registration_submitted", { registration_type: "trial", offer: "30_day_trial" });
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: effectiveCompanyName,
          contact_name: fullName,
          contact_email: email,
          contact_phone: phone || undefined,
          password,
          product,
          addon_ids: [],
          addon_quantities: {},
          beta_code: betaCode || undefined,
          start_on_free: false,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Registration failed");

      trackMarketingEvent("registration_completed", {
        registration_type: "trial",
        offer: "30_day_trial",
        email_confirmation_required: true,
      });
      trackMarketingEvent("sign_up", {
        method: "email",
        registration_type: "trial",
        offer: "30_day_trial",
      });
      setDone(true);
    } catch (err) {
      trackMarketingEvent("registration_failed", { registration_type: "trial" });
      toast({ title: "Registration failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  const ROLE_LABELS: Record<string, string> = {
    admin: "Admin",
    office_staff: "Office Staff",
    technician: "Technician",
    bookkeeper: "Bookkeeper",
    accountant: "Accountant",
  };

  const validateCompanyDetailsStep = () => {
    const missing: string[] = [];
    if (!fullName.trim()) {
      missing.push("Your Full Name");
      setFieldError("fullName", "Full name is required.");
    }
    if (!email.trim()) {
      missing.push("Email Address");
      setFieldError("email", "Email address is required.");
    }
    if (missing.length > 0) {
      showMissingFieldsToast(missing);
      return false;
    }
    return true;
  };

  const combinedPlan = publicPlans.find((plan) => plan.id === "f7f16b0d-4c5f-45d7-bb8b-b0515c289f33" && plan.per_user_price != null);

  if (done) {
    return (
      <main className="desk min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md p-8 bg-white rounded-xl border text-center space-y-5">
          <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8 text-emerald-600" />
          </div>
          <h1 className="text-2xl font-display font-bold">Check your email</h1>
          <p className="text-muted-foreground">
            We sent a confirmation link to <strong>{email}</strong>. Click it to activate your account, then sign in.
          </p>
          <Button className="w-full mt-2" onClick={() => navigate("/login")}>Go to Sign In</Button>
        </div>
      </main>
    );
  }


  const stepIndicator = <ol className="desk-progress">
    {["Plan","Your details","Password"].map((label,i)=><li key={label} aria-current={step===i+1?"step":undefined}>{i+1}. {label}</li>)}
  </ol>;

  return (
    <main className="desk desk-register">
      <div className="desk-register-inner">
        <aside><a href="/" className="desk-logo"><DeskMark/>TradeWorkDesk</a>
        <h2>Your website and your working day, together.</h2>
        <p>Try the website builder, book jobs and send invoices. No card required.</p>
        <img src="/desk/dash.webp" width="1110" height="600" alt="An example day in the TradeWorkDesk diary"/></aside>
        <div className="desk-form">
          <a href="/" className="desk-logo"><DeskMark/>TradeWorkDesk</a>
          <h1>{mode==="company"?"Start your free trial":"Join your team"}</h1>
        <div className="flex gap-1 p-1 bg-slate-100 rounded-xl mb-4">
          <button
            className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors ${mode === "company" ? "bg-white shadow-sm text-foreground" : "text-muted-foreground"}`}
            onClick={() => { setMode("company"); setStep(1); }}
          >
            <Building2 className="w-4 h-4 inline mr-1.5 -mt-0.5" />Start Free Trial
          </button>
          <button
            className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors ${mode === "invite" ? "bg-white shadow-sm text-foreground" : "text-muted-foreground"}`}
            onClick={() => setMode("invite")}
          >
            Join Existing Company
          </button>
        </div>

        {mode === "invite" && (
          <p className="text-xs text-muted-foreground text-center mb-4">
            Use this if your employer has invited you to join their existing company workspace.
          </p>
        )}

        {mode === "invite" ? (
          <form
            onSubmit={handleInviteSubmit}
            onInvalid={() => trackMarketingEvent("registration_validation_failed", {
              registration_type: "invite",
              reason: "invalid_form_field",
            })}
            className="space-y-3.5"
          >
            <div className="space-y-2">
              <Label htmlFor="desk-0">Invite Code</Label>
              <div className="relative">
                <Input id="desk-0"
                  value={code}
                  onChange={e => { setCode(e.target.value); setCodeResult(null); setCodeError(""); clearFieldError("inviteCode"); }}
                  onBlur={() => validateCode(code)}
                  placeholder="e.g. A1B2C3D4E5"
                  className={`font-mono uppercase pr-10 ${(codeResult?.valid ? "border-emerald-400 focus-visible:ring-emerald-300" : codeError ? "border-destructive focus-visible:ring-destructive/30" : "")} ${fieldErrors.inviteCode ? "border-destructive focus-visible:ring-destructive/30" : ""}`}
                  required
                />
                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                  {validating && <div className="w-4 h-4 border-2 border-primary/50 border-t-primary rounded-full animate-spin" />}
                  {codeResult?.valid && !validating && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                  {codeError && !validating && <AlertCircle className="w-4 h-4 text-destructive" />}
                </div>
              </div>
              {codeResult?.valid && (
                <p className="text-xs text-emerald-600 font-medium">Valid — you'll be registered as <strong>{ROLE_LABELS[codeResult.role] ?? codeResult.role}</strong></p>
              )}
              {fieldErrors.inviteCode && <p className="text-xs text-destructive">{fieldErrors.inviteCode}</p>}
              {codeError && <p className="text-xs text-destructive">{codeError}</p>}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="desk-1">Full Name</Label>
                <Input id="desk-1" placeholder="Jane Smith" aria-invalid={!!fieldErrors.fullName} aria-describedby={fieldErrors.fullName?"err-fullName":undefined} value={fullName} onChange={e => { setFullName(e.target.value); clearFieldError("fullName"); }} className={fieldErrors.fullName ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                {fieldErrors.fullName && <p role="alert" id="err-fullName" className="text-xs text-destructive">{fieldErrors.fullName}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="desk-2">Email Address</Label>
                <Input id="desk-2" autoComplete="email" type="email" placeholder="jane@example.com" aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email?"err-email":undefined} value={email} onChange={e => { setEmail(e.target.value); clearFieldError("email"); }} className={fieldErrors.email ? "border-destructive focus-visible:ring-destructive/30" : ""} required readOnly={!!getEmailFromUrl()} />
                {fieldErrors.email && <p role="alert" id="err-email" className="text-xs text-destructive">{fieldErrors.email}</p>}
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="desk-3">Password</Label>
                <div className="relative">
                  <Input id="desk-3" type={showPassword ? "text" : "password"} placeholder="Min. 8 characters" aria-invalid={!!fieldErrors.password} aria-describedby={fieldErrors.password?"err-password":undefined} value={password} onChange={e => { setPassword(e.target.value); clearFieldError("password"); }} className={fieldErrors.password ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.password && <p role="alert" id="err-password" className="text-xs text-destructive">{fieldErrors.password}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="desk-4">Confirm Password</Label>
                <div className="relative">
                  <Input id="desk-4" type={showPassword ? "text" : "password"} placeholder="Repeat password" aria-invalid={!!fieldErrors.confirmPassword} aria-describedby={fieldErrors.confirmPassword?"err-confirmPassword":undefined} value={confirmPassword} onChange={e => { setConfirmPassword(e.target.value); clearFieldError("confirmPassword"); }} className={fieldErrors.confirmPassword ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.confirmPassword && <p role="alert" id="err-confirmPassword" className="text-xs text-destructive">{fieldErrors.confirmPassword}</p>}
              </div>
            </div>
            <Button type="submit" className="w-full h-12 text-base mt-2" disabled={loading || !codeResult?.valid}>
              {loading ? "Creating account..." : "Create Account"}
            </Button>
          </form>
        ) : (
          <>
            {stepIndicator}

            {step === 1 && (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground text-center font-medium">Job management and your business website, together</p>
                <div className="p-4 rounded-xl border-2 border-primary bg-primary/5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">TradeWorkDesk</span>
                    <span className="font-bold text-primary">
                      {combinedPlan ? `£${Number(combinedPlan.monthly_price).toFixed(2)}/mo + VAT` : plansLoading ? "Loading…" : "Pricing unavailable"}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground mt-2">Website builder, jobs, scheduling, invoicing and customer records. Two users included.</p>
                  {combinedPlan?.per_user_price != null && <p className="text-sm text-muted-foreground">Additional users: £{Number(combinedPlan.per_user_price).toFixed(2)}/month each + VAT.</p>}
                </div>
                {plansError && <p className="text-sm text-destructive text-center">Could not load pricing. Please try again later.</p>}
                <p className="text-xs text-center text-muted-foreground">{trialDays}-day free trial with £5 credits each for SMS messaging, UK address lookup, and AI Helper.</p>
                <p className="text-xs text-center text-muted-foreground">Prices are fixed for the first 12 months. After that, the base and additional-user monthly prices may each increase by up to £2 once a year, with at least 30 days' notice.</p>
                <Button
                  className="w-full h-12 text-base mt-2"
                  disabled={!combinedPlan}
                  onClick={() => {
                    trackMarketingEvent("registration_step_completed", { step: 1, registration_type: "trial" });
                    setStep(2);
                  }}
                >
                  Next: Your Details <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground text-center">
                  Company and contact details
                </p>
                <div className="space-y-2">
                  <Label htmlFor="desk-5">Your Full Name</Label>
                  <Input id="desk-5" placeholder="Jane Smith" aria-invalid={!!fieldErrors.fullName} aria-describedby={fieldErrors.fullName?"err-fullName":undefined} value={fullName} onChange={e => { setFullName(e.target.value); clearFieldError("fullName"); }} className={fieldErrors.fullName ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                  {fieldErrors.fullName && <p role="alert" id="err-fullName" className="text-xs text-destructive">{fieldErrors.fullName}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="desk-6">Business / Trading Name <span className="text-xs text-muted-foreground">(defaults to your name if left blank)</span></Label>
                  <Input id="desk-6" placeholder={fullName || "e.g. Smith Plumbing"} value={companyName} onChange={e => setCompanyName(e.target.value)} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="desk-7">Email Address</Label>
                    <Input id="desk-7" autoComplete="email" type="email" placeholder="jane@company.com" aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email?"err-email":undefined} value={email} onChange={e => { setEmail(e.target.value); clearFieldError("email"); }} className={fieldErrors.email ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                    {fieldErrors.email && <p role="alert" id="err-email" className="text-xs text-destructive">{fieldErrors.email}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="desk-8">Phone (optional)</Label>
                    <Input id="desk-8" autoComplete="tel" type="tel" placeholder="07xxx" value={phone} onChange={e => setPhone(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-col-reverse sm:flex-row gap-3">
                  <Button variant="outline" className="flex-1 h-12" type="button" onClick={() => setStep(1)}>
                    <ArrowLeft className="w-4 h-4 mr-2" /> Back
                  </Button>
                  <Button className="flex-1 h-12 text-base" onClick={() => {
                    if (!validateCompanyDetailsStep()) {
                      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.desk-form input[aria-invalid="true"]')?.focus());
                      return;
                    }
                    trackMarketingEvent("registration_step_completed", { step: 2, registration_type: "trial" });
                    setStep(3);
                  }}>
                    Next: Password <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </div>
              </div>
            )}

            {step === 3 && (
              <form
                onSubmit={handleCompanySubmit}
                onInvalid={() => trackMarketingEvent("registration_validation_failed", {
                  registration_type: "trial",
                  step: 3,
                  reason: "invalid_form_field",
                })}
                className="space-y-4"
              >
                <p className="text-sm text-muted-foreground text-center">Set your login credentials</p>
                <div className="p-3 rounded-lg bg-slate-50 border text-sm">
                  <p className="font-medium">{companyName || fullName}</p>
                  <p className="text-xs text-muted-foreground">
                    {fullName} &middot; {email}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Product: <span className="font-medium">TradeWorkDesk</span>
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="desk-9">Password</Label>
                  <Input id="desk-9" autoComplete="new-password" type="password" placeholder="Min. 8 characters" aria-invalid={!!fieldErrors.password} aria-describedby={fieldErrors.password?"err-password":undefined} value={password} onChange={e => { setPassword(e.target.value); clearFieldError("password"); }} className={fieldErrors.password ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                  {fieldErrors.password && <p role="alert" id="err-password" className="text-xs text-destructive">{fieldErrors.password}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="desk-10">Confirm Password</Label>
                  <Input id="desk-10" autoComplete="new-password" type="password" placeholder="Repeat password" aria-invalid={!!fieldErrors.confirmPassword} aria-describedby={fieldErrors.confirmPassword?"err-confirmPassword":undefined} value={confirmPassword} onChange={e => { setConfirmPassword(e.target.value); clearFieldError("confirmPassword"); }} className={fieldErrors.confirmPassword ? "border-destructive focus-visible:ring-destructive/30" : ""} required />
                  {fieldErrors.confirmPassword && <p role="alert" id="err-confirmPassword" className="text-xs text-destructive">{fieldErrors.confirmPassword}</p>}
                </div>
                <div className="flex flex-col-reverse sm:flex-row gap-3">
                  <Button variant="outline" className="flex-1 h-12" type="button" onClick={() => setStep(2)}>
                    <ArrowLeft className="w-4 h-4 mr-2" /> Back
                  </Button>
                  <Button type="submit" className="flex-1 h-12 text-base" disabled={loading}>
                    {loading ? "Setting up..." : `Start ${trialDays}-Day Trial`}
                  </Button>
                </div>
                <p className="text-xs text-center text-muted-foreground">
                  No credit card required. Full access during your trial, including starter usage credits for SMS, address lookup, and AI writing.
                </p>
              </form>
            )}
          </>
        )}

          <p className="text-center text-sm text-muted-foreground mt-4">
            Already have an account?{" "}
            <button type="button" onClick={() => navigate("/login")} className="text-primary font-medium hover:underline">
              Sign in
            </button>
          </p>
        </div>
      </div>
    </main>
  );
}
