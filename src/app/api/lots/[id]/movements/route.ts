import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const movementSchema = z.object({
  movement_type: z.enum(["liberacion", "descarte_evaluacion", "descarte_liberado", "ajuste"]),
  quantity: z.number().int().positive("La cantidad debe ser un entero positivo."),
  reason: z.string().max(500).optional().nullable(),
  occurred_at: z.string().datetime({ offset: true }).optional(),
  idempotency_key: z.string().min(4).max(128).optional().nullable(),
  ajuste_sign: z.union([z.literal(1), z.literal(-1)]).default(1),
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

  const parsed = movementSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos de movimiento inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_record_lot_movement", {
    p_lot_id: id,
    p_movement_type: parsed.data.movement_type,
    p_quantity: parsed.data.quantity,
    p_reason: parsed.data.reason ?? null,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    p_idempotency_key: parsed.data.idempotency_key ?? null,
    p_ajuste_sign: parsed.data.ajuste_sign,
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
