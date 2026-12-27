import type { Metadata } from "next";
import { Suspense } from "react";
import { LogoMark, TAGLINE } from "@/components/brand";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

/** `data-auth-page` hides the app frame (sidebar, mobile bar) via CSS, so this page stands alone. */
export default function LoginPage() {
  return (
    <div data-auth-page className="flex min-h-[calc(100dvh-6rem)] items-center justify-center">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <LogoMark size={56} />
          <p className="font-display text-2xl font-bold tracking-tight">Citizen Dev</p>
          <p className="text-balance text-muted">{TAGLINE}</p>
        </div>
        <div className="card space-y-5 p-6 ">
          <div className="space-y-1 text-center">
            <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
            <p className="text-sm text-muted">Say it in plain words. Claude builds it, and people approve every step.</p>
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
