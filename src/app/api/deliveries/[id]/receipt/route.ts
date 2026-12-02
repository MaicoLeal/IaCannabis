import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const receiptSchema = z.object({
  occurred_at: z.string().datetime({ offset: true }).optional(),
  notes: z.string().max(600).optional().nullable(),
  idempotency_key: z.string().min(4).max(128).optional().nullable(),
  items: z
    .array(
      z.object({
        delivery_item_id: z.string().uuid(),
        received_quantity: z.number().int().min(0, "La cantidad recibida no puede ser negativa."),
        discrepancy_reason: z.string().max(500).optional().nullable(),
      })
    )
    .min(1, "Debe incluir al menos un ítem para confirmar recepción."),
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

  const parsed = receiptSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos de recepción inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_confirm_delivery_receipt", {
    p_delivery_id: id,
    p_items: parsed.data.items,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    p_notes: parsed.data.notes ?? null,
    p_idempotency_key: parsed.data.idempotency_key ?? null,
  });

  if (error) return mapDbErrorToResponse(error);
  const status = data?.idempotent_replay ? 200 : 201;
  return NextResponse.json({ data }, { status });
}
