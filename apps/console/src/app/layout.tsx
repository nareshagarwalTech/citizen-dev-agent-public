import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { ActingAs } from "@/components/acting-as";
import { AppShell } from "@/components/app-shell";
import { StaticNavLinks } from "@/components/nav-links";
import { RoleBell, RoleNav } from "@/components/shell-slots";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: { default: "Citizen Dev", template: "%s · Citizen Dev" },
  description: "Plain-English requests become approved, built, tested and merged features, grounded in ABC Co's knowledge base.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${sans.variable} ${mono.variable}`}>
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
