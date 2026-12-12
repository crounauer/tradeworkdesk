import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) }, dedupe: ["react", "react-dom"] },
  esbuild: { jsx: "automatic" },
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client", "react-hook-form", "zod",
      "@tanstack/react-query", "wouter", "react/jsx-dev-runtime", "date-fns", "lucide-react",
      "@radix-ui/react-slot", "@radix-ui/react-dialog", "@radix-ui/react-checkbox",
      "class-variance-authority", "@supabase/supabase-js", "clsx", "tailwind-merge"],
  },
  test: {
    include: ["src/hooks/use-service-record-draft.test.ts", "src/pages/dashboard-schedule.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
