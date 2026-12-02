import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { TraceabilityClient } from "@/components/TraceabilityClient";

export default async function TraceabilityPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <TraceabilityClient userRole={ctx.profile.role} />;
}
