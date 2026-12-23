import { MessagesSquare } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AskChat } from "@/components/ask/ask-chat";
import { HowItWorks } from "@/components/how-it-works";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { GUIDES } from "@/lib/screen-guides";

export const metadata: Metadata = { title: "Ask" };

/** The full-page view of Ask (the floating button opens the same conversation in a panel on every page). */
export default function AskPage({ searchParams }: PageProps<"/ask">) {
  return (
    <div className="space-y-6">
      <PageHeader icon={MessagesSquare} section="Work" title="Ask">
        Ask anything about the product, the delivery board or customer feedback. You see each lookup as Claude makes it, then the answer as it&apos;s
        written, with sources. It can propose a request; you decide whether to create it.
      </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Chat searchParams={searchParams} />
      </Suspense>
      <HowItWorks guide={GUIDES.ask} />
    </div>
  );
}

async function Chat({ searchParams }: { searchParams: PageProps<"/ask">["searchParams"] }) {
  await connection();
  await requireUser();
  const t = (await searchParams).t;
  const threadId = typeof t === "string" && /^[0-9a-f-]{36}$/i.test(t) ? t : null;
  return <AskChat variant="page" initialThread={threadId} />;
}
