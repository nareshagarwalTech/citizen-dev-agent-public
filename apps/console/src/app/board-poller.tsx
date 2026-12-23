"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Localhost stand-in for board webhooks: checks GitHub Issues / Jira every 30 seconds while this page is open. */
export function BoardPoller({ name }: { name: string }) {
  const router = useRouter();
  const [status, setStatus] = useState(`Watching ${name}…`);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/tracker/sync", { method: "POST" });
        const body = (await res.json()) as { started?: string[]; skipped?: string[]; error?: string };
        if (stopped) return;
        if (body.error) setStatus(`${name} sync error: ${body.error}`);
        else if (body.started?.length) {
          setStatus(`Picked up from ${name}: ${body.started.join(", ")}`);
          router.refresh();
        } else setStatus(`${name} checked ${new Date().toLocaleTimeString()}${body.skipped?.length ? ` · skipped: ${body.skipped.join("; ")}` : ""}`);
      } catch {
        if (!stopped) setStatus(`${name} sync unavailable`);
      }
    };
    void tick();
    const timer = setInterval(tick, 30_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [router]);

  return (
    <p role="status" className="text-xs text-muted">
      {status}
    </p>
  );
}
