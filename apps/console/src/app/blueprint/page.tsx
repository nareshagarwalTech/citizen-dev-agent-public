import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { Blueprint } from "./blueprint";

export const metadata: Metadata = { title: "Blueprint" };

/** How the whole system fits together: the technical architecture and the business flow, both interactive. */
export default function BlueprintPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading the blueprint…</p>}>
      <SignedIn />
    </Suspense>
  );
}

async function SignedIn() {
  await connection();
  await requireUser();
  return <Blueprint />;
}
