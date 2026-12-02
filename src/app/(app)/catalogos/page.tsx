import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { CatalogsClient } from "@/components/CatalogsClient";

export default async function CatalogsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");
  return <CatalogsClient userRole={ctx.profile.role} />;
}
