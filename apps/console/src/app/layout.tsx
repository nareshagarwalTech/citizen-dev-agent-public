import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { ActingAs } from "@/components/acting-as";
import { AppShell } from "@/components/app-shell";
import { TAGLINE } from "@/components/brand";
import { StaticNavLinks } from "@/components/nav-links";
import { RoleBell, RoleNav } from "@/components/shell-slots";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage" });

export const metadata: Metadata = {
  title: { default: "Citizen Dev", template: "%s · Citizen Dev" },
  description: `${TAGLINE} Say it in plain words, approve it, and Claude builds it.`,
  appleWebApp: { title: "Citizen Dev" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#121929" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${sans.variable} ${mono.variable} ${display.variable}`}>
      <body className="flex min-h-full flex-col">
        <AppShell
          persona={
            <Suspense fallback={<div className="h-12" />}>
              <ActingAs />
            </Suspense>
          }
          nav={
            <Suspense fallback={<StaticNavLinks />}>
              <RoleNav />
            </Suspense>
          }
          bell={
            <Suspense fallback={<span className="size-9" />}>
              <RoleBell />
            </Suspense>
          }
          mobileBell={
            <Suspense fallback={<span className="size-9" />}>
              <RoleBell align="right" />
            </Suspense>
          }
        >
          {children}
        </AppShell>
      </body>
    </html>
  );
}
