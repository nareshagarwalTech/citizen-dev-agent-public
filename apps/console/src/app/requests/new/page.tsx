import { FilePlus2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import { Suspense } from "react";
import { NewRequestForm } from "./new-request-form";

export const metadata: Metadata = { title: "New request" };
// Drafting runs the story, reviewer and mockup agents.
export const maxDuration = 300;

const EXAMPLES = [
  "Wholesale buyers want to download the lots they're looking at as a spreadsheet so they can plan orders.",
  "Customers keep asking us to email them their trade-in quote so they don't lose it.",
  "Pricing wants to see who changed a base price and when.",
];

export default function NewRequestPage({ searchParams }: PageProps<"/requests/new">) {
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader icon={FilePlus2} section="Work" title="What do you need?">
          Describe the change in your own words. The story agent checks ABC Co&apos;s knowledge base, asks if anything is
          unclear, and drafts a story for the product owner to approve.
        </PageHeader>
      <Suspense fallback={<NewRequestForm examples={EXAMPLES} />}>
        <WithContext searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** When opened from the client app's "Request a change" button, show which screen the request is about. */
async function WithContext({ searchParams }: Pick<PageProps<"/requests/new">, "searchParams">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const screen = one(sp.screen);
  const valid = /^\/admin(\/[a-z0-9-]+)*$/.test(screen);
  return (
    <NewRequestForm
      examples={EXAMPLES}
      context={valid ? { screen, label: one(sp.label).slice(0, 60) || screen } : undefined}
    />
  );
}
