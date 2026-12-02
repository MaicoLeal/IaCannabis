import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { LotsClient } from "@/components/LotsClient";

export default async function LotsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <LotsClient userRole={ctx.profile.role} />;
}
