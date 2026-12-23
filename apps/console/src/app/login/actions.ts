"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { signIn, signOut } from "@/lib/auth";
import { audit } from "@/server/audit";

export async function signInAction(_prev: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const passcode = String(formData.get("passcode") ?? "");
  if (!name) return { error: "Enter your name." };
  if (!(await signIn(name, passcode))) return { error: "That passcode is not correct." };
  await audit(await getDb(), name, "session.sign_in");
  // Only same-site paths: never an open redirect.
  const next = String(formData.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function signOutAction() {
  await signOut();
  redirect("/login");
}
