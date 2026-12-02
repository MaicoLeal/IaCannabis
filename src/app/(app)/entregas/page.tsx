import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { DeliveriesClient } from "@/components/DeliveriesClient";

export default async function DeliveriesPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <DeliveriesClient userRole={ctx.profile.role} />;
}
