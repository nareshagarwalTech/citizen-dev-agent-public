"use server";

import { requireUser } from "@/lib/auth";
import { redactPii, scanInput, type Finding } from "@/server/input-scanner";

export type ScanState = { findings?: Finding[]; redacted?: string };

/** Live scanner tester: shows what the scanner would do. Nothing is stored or sent to a model. */
export async function scanAction(_prev: ScanState, formData: FormData): Promise<ScanState> {
  await requireUser();
  const text = String(formData.get("text") ?? "").slice(0, 4000);
  return { findings: scanInput(text), redacted: redactPii(text) };
}
