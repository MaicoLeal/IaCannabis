import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { TraceabilityClient } from "@/components/TraceabilityClient";

export default async function QrLookupPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  const { code } = await params;
  return <TraceabilityClient initialCode={decodeURIComponent(code)} userRole={ctx.profile.role} />;
}
