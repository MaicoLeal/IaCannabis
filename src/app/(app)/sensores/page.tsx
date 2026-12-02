import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { SensorsClient } from "@/components/SensorsClient";

export default async function SensorsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <SensorsClient userRole={ctx.profile.role} />;
}
