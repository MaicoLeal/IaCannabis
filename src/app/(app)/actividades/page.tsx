import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { ActivitiesClient } from "@/components/ActivitiesClient";

export default async function ActivitiesPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <ActivitiesClient userRole={ctx.profile.role} />;
}
