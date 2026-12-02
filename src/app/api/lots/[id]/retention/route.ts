import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const retentionSchema = z.object({
  retain: z.boolean(),
  reason: z.string().min(3, "Debe indicar el motivo de la retención o levantamiento.").max(500),
  occurred_at: z.string().datetime({ offset: true }).optional(),
});

export async function POST(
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

  const parsed = retentionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_set_lot_retention", {
    p_lot_id: id,
    p_retain: parsed.data.retain,
    p_reason: parsed.data.reason,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
