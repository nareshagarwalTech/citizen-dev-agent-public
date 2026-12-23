import type { Metadata } from "next";
import { Suspense } from "react";
import { Wordmark } from "@/components/brand";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

/** `data-auth-page` hides the app frame (sidebar, mobile bar) via CSS, so this page stands alone. */
export default function LoginPage() {
  return (
    <div data-auth-page className="flex min-h-[calc(100vh-6rem)] items-center justify-center">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <Wordmark />
        </div>
        <div className="card space-y-5 p-6 shadow-[0_12px_40px_rgb(16_24_40/0.08)]">
          <div className="space-y-1 text-center">
            <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
            <p className="text-sm text-muted">Turn plain-English requests into shipped changes, with people approving every step.</p>
          </div>
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
          <p className="border-t border-line pt-4 text-center text-xs text-muted">Demo sign-in. The production design uses company SSO with roles.</p>
        </div>
      </div>
    </div>
  );
}
