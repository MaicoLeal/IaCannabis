import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const createDeliverySchema = z.object({
  code: z.string().min(2, "El código de entrega es obligatorio.").max(40),
  producer_id: z.string().uuid("Productor inválido."),
  receipt_reference: z.string().min(2, "La referencia del comprobante es obligatoria.").max(120),
  occurred_at: z.string().datetime({ offset: true }).optional(),
  notes: z.string().max(600).optional().nullable(),
  idempotency_key: z.string().min(4, "Clave de idempotencia obligatoria.").max(128),
  items: z
    .array(
      z.object({
        lot_id: z.string().uuid(),
        quantity: z.number().int().positive("La cantidad por lote debe ser mayor a cero."),
      })
    )
    .min(1, "Agregue al menos un lote a la entrega."),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { data, error } = await ctx.supabase
    .from("deliveries")
    .select(`
      *,
      producers(id, code, name, community_or_zone),
      responsible:profiles!deliveries_responsible_profile_id_fkey(id, full_name, role),
      delivery_items(
        id,
        quantity,
        received_quantity,
        discrepancy_quantity,
        discrepancy_reason,
        received_at,
        lot_id,
        seedling_lots(
          id,
          code,
          qr_code,
          mother_plants(
            id,
            code,
            qr_code,
            genetics(id, code, name)
          )
        )
      )
    `)
    .order("occurred_at", { ascending: false })
    .limit(100);

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ deliveries: data ?? [] });
}

export async function POST(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = createDeliverySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos de entrega inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_create_delivery", {
    p_code: parsed.data.code,
    p_producer_id: parsed.data.producer_id,
    p_receipt_reference: parsed.data.receipt_reference,
    p_items: parsed.data.items,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    p_notes: parsed.data.notes ?? null,
    p_idempotency_key: parsed.data.idempotency_key,
  });

  if (error) return mapDbErrorToResponse(error);
  const status = data?.idempotent_replay ? 200 : 201;
  return NextResponse.json({ data }, { status });
}
