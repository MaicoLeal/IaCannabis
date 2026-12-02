import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError } from "@/lib/http";

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) {
    return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");
  }
  return NextResponse.json({ profile: ctx.profile });
}
