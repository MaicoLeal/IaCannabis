import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const reverseSchema = z.object({
  reason: z.string().min(3, "El estorno requiere un motivo explícito.").max(500),
  occurred_at: z.string().datetime({ offset: true }).optional(),
  idempotency_key: z.string().min(4).max(128).optional().nullable(),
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

  const parsed = reverseSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_reverse_lot_movement", {
    p_movement_id: id,
    p_reason: parsed.data.reason,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    p_idempotency_key: parsed.data.idempotency_key ?? null,
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
