import { DeskAuth } from "@/components/desk-auth";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/hooks/use-toast";

export default function ResetPassword() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const { toast } = useToast();
  const [, navigate] = useLocation();

  useEffect(() => {
    let active = true;

    const syncRecoveryState = async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      setReady(!!data.session);
      setCheckingSession(false);
    };

    syncRecoveryState();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") {
        setReady(true);
        setCheckingSession(false);
        return;
      }

      setReady(!!session);
      setCheckingSession(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password.length < 8) {
      toast({
        title: "Password too short",
        description: "Use at least 8 characters.",
        variant: "destructive",
      });
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: "Passwords do not match",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      toast({
        title: "Password updated",
        description: "Sign in with your new password.",
      });

      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        console.error("[password-reset] Failed to end recovery session:", signOutError.message);
      }
      navigate("/login?password_reset=1");
    } catch (err) {
      toast({
        title: "Reset failed",
        description: err instanceof Error ? err.message : "Could not update your password.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <DeskAuth title="Reset your password">
        {checkingSession ? (
          <div className="text-center text-sm text-muted-foreground">Checking your reset link...</div>
        ) : ready ? (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <KeyRound className="w-5 h-5 text-primary flex-shrink-0" />
              <p className="text-sm text-foreground">Choose a new password with at least 8 characters.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">New Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm Password</Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>

            <Button type="submit" className="w-full h-12 text-base" disabled={loading}>
              {loading ? "Updating password..." : "Update Password"}
            </Button>
          </form>
        ) : (
          <div className="space-y-4 text-center">
            <p className="text-sm text-muted-foreground">
              This reset link is missing or has expired. Request a fresh one from the login screen.
            </p>
            <Button asChild className="w-full h-12 text-base">
              <Link href="/login">Back to sign in</Link>
            </Button>
          </div>
        )}
    </DeskAuth>
  );
}
