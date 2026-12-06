import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bot, ExternalLink, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

async function apiFetch(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error((error as { error?: string }).error || `HTTP ${response.status}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

interface Website {
  llms_txt: string | null;
  domains: Array<{
    domain: string;
    is_active: boolean;
    is_platform_subdomain: boolean;
    verification_status: string;
  }>;
  status: "draft" | "published";
}

export default function WebsiteLlms() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [content, setContent] = useState("");

  const { data: website, isLoading } = useQuery<Website>({
    queryKey: ["/api/website"],
    queryFn: () => apiFetch("/api/website"),
  });

  useEffect(() => {
    if (website) setContent(String(website.llms_txt || ""));
  }, [website]);

  const saveMutation = useMutation({
    mutationFn: () => apiFetch("/api/website", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llms_txt: content }),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/website"] });
      toast({ title: "AI website file saved" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save", description: error.message, variant: "destructive" });
    },
  });

  const activeCustomDomain = website?.domains.find((domain) =>
    !domain.is_platform_subdomain &&
    domain.is_active &&
    domain.verification_status === "verified",
  );
  const platformDomain = website?.domains.find((domain) =>
    domain.is_platform_subdomain && domain.is_active,
  );
  const publicDomain = activeCustomDomain?.domain || platformDomain?.domain;
  const publicUrl = publicDomain ? `https://${publicDomain}/llms.txt` : null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!website) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">Create your website before editing llms.txt.</p>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Bot className="w-5 h-5 text-primary" />
            <h1 className="text-2xl font-bold">AI Website File</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Edit the llms.txt file that helps AI assistants understand and recommend your business.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/website">
            <ArrowLeft className="w-4 h-4 mr-1" /> Back
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">llms.txt</CardTitle>
          <CardDescription>
            Use plain Markdown. Include your business, services, locations, contact details, and useful website links.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            className="min-h-[420px] font-mono text-sm"
            aria-label="llms.txt content"
          />
          <div className="flex items-center justify-between gap-3">
            {publicUrl ? (
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              >
                Open public file <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              <span className="text-xs text-muted-foreground">
                Connect a domain or publish the site to make the file publicly available.
              </span>
            )}
            <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Save className="w-4 h-4 mr-2" />
              )}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
