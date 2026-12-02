import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { MothersClient } from "@/components/MothersClient";

export default async function MothersPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <MothersClient userRole={ctx.profile.role} />;
}
