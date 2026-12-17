import { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { MarketingLayout } from "@/components/marketing-layout";

export function ToolsPublicLayout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [location] = useLocation();

  // Logged-in users get the standard app layout (no banner needed)
  if (session) return <>{children}</>;

  const isOilTool = location.includes("oil") || location.includes("flue-siting") || location.includes("ventilation");
  const isGasTool = location.includes("gas-flue") || location.includes("condensate");
  const workflow = isOilTool
    ? {
        page: "/oil-engineer-software",
        label: "See oil engineer software",
        copy: "Attach this result to the right job, retain the OFTEC evidence and keep the next service visible to the whole team.",
      }
    : isGasTool
      ? {
          page: "/gas-engineer-software",
          label: "See gas engineer software",
          copy: "Save the completed check against the right customer and appliance, then keep jobs, records and follow-up work together.",
        }
      : {
          page: "/job-management-software-heating-engineers",
          label: "See heating engineer job management",
          copy: "Keep this calculation with the job, customer, appliance and invoice instead of rebuilding the paper trail later.",
        };

  return (
    <MarketingLayout>
      {/* Tool content */}
      {children}

      {/* Save-to-job CTA — sits between tool content and marketing footer */}
      <div className="bg-primary text-white">
        <div className="max-w-4xl mx-auto px-4 py-12 text-center space-y-4">
          <h2 className="text-xl font-semibold">Save results directly to your jobs</h2>
          <p className="text-primary-foreground/80 text-sm max-w-md mx-auto">
            {workflow.copy}
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link href="/register" data-trial-source={location}>
              <Button variant="secondary" className="gap-2 font-semibold">
                Start 30-Day Free Trial <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link href={workflow.page} className="text-sm font-medium text-white underline underline-offset-4 hover:text-white/90">
              {workflow.label}
            </Link>
            <Link href="/login" className="text-sm text-white/70 hover:text-white transition-colors">
              Already have an account? Log in
            </Link>
          </div>
        </div>
      </div>
    </MarketingLayout>
  );
}
