import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { AppShell } from "@/components/AppShell";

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
