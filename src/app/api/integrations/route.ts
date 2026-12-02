import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { isGlobalIntegrationsEnabled } from "@/lib/adapters/integrations-adapter";

const updateIntegrationSchema = z.object({
  integration_type: z.enum(["alerts", "n8n", "reports"]),
  enabled: z.boolean(),
  settings: z.record(z.unknown()).optional(),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const [configsRes, alertsRes] = await Promise.all([
    ctx.supabase.from("integration_configs").select("*").order("integration_type"),
    ctx.supabase.from("alert_events").select("*").order("created_at", { ascending: false }).limit(20),
  ]);

  const err = configsRes.error || alertsRes.error;
  if (err) return mapDbErrorToResponse(err);

  return NextResponse.json({
    global_integrations_enabled: isGlobalIntegrationsEnabled(),
    configs: configsRes.data ?? [],
    alerts: alertsRes.data ?? [],
  });
}

export async function PATCH(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");
  if (!canPerform(ctx.profile.role, PERMISSIONS.manageIntegrations)) {
    return jsonError("Solo Administrador puede modificar integraciones.", 403, "FORBIDDEN");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = updateIntegrationSchema.safeParse(body);
  if (!parsed.success) return jsonError("Datos inválidos.", 400);

  const { data, error } = await ctx.supabase
    .from("integration_configs")
    .upsert(
      {
        organization_id: ctx.profile.organization_id,
        integration_type: parsed.data.integration_type,
        enabled: parsed.data.enabled,
        settings: parsed.data.settings ?? {},
        updated_by: ctx.profile.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,integration_type" }
    )
    .select()
    .single();

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data });
}
