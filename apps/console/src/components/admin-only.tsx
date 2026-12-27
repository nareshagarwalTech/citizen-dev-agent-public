import type { LucideIcon } from "lucide-react";
import { SwitchToButton } from "./acting-as-select";
import { PageHeader } from "./page-header";

/** What anyone but the platform admin sees on an admin page. */
export function AdminOnly({ icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <div className="space-y-4">
      <PageHeader icon={icon} section="Under the hood" title={title} />
      <div className="card space-y-2 text-sm" role="status">
        <p>This page shows prompts and traces, so it is for the platform admin.</p>
        <SwitchToButton personaId="morgan" label="Switch to Morgan (Platform admin)" />
      </div>
    </div>
  );
}
