import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const updateMotherSchema = z.object({
  new_sector_id: z.string().uuid().optional().nullable(),
  new_status: z.enum(["activa", "en_cuarentena", "inactiva", "descartada"]).optional().nullable(),
  reason: z.string().min(2, "Debe indicar el motivo del cambio.").max(400),
  occurred_at: z.string().datetime({ offset: true }).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = updateMotherSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_update_mother_plant_state", {
    p_mother_plant_id: id,
    p_new_sector_id: parsed.data.new_sector_id ?? null,
    p_new_status: parsed.data.new_status ?? null,
    p_reason: parsed.data.reason,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data });
}
