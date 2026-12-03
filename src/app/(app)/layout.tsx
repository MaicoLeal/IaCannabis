import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { AppShell } from "@/components/AppShell";

// Authenticated pages depend on the user's session and Supabase at request time.
// Never prerender them at build time (Vercel builds may run without runtime secrets).
export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  return <AppShell profile={ctx.profile}>{children}</AppShell>;
}
