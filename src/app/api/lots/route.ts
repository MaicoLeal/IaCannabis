import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { evaluateOperationalLimit } from "@/domain/balances";
import type { OperationalLimit } from "@/domain/types";

const createLotSchema = z.object({
  code: z.string().min(2, "El código del lote es obligatorio.").max(40),
  mother_plant_id: z.string().uuid("Planta madre inválida."),
  sector_id: z.string().uuid("Sector inválido."),
  initial_quantity: z.number().int().positive("La cantidad inicial debe ser mayor a cero."),
  occurred_at: z.string().datetime({ offset: true }).optional(),
  notes: z.string().max(600).optional().nullable(),
  idempotency_key: z.string().max(128).optional().nullable(),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { searchParams } = new URL(request.url);
  const motherId = searchParams.get("mother_plant_id");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const stateFilter = searchParams.get("state");

  let query = ctx.supabase
    .from("lot_balances_v")
    .select("*")
    .order("occurred_at", { ascending: false });

  if (motherId) query = query.eq("mother_plant_id", motherId);
  if (from) query = query.gte("occurred_at", `${from}T00:00:00Z`);
  if (to) query = query.lte("occurred_at", `${to}T23:59:59Z`);

  const [lotsRes, limitsRes, movementsRes] = await Promise.all([
    query,
    ctx.supabase.from("operational_limits").select("*").eq("active", true),
    ctx.supabase
      .from("lot_movements")
      .select("*, creator:profiles!lot_movements_created_by_fkey(full_name)")
      .order("recorded_at", { ascending: false })
      .limit(200),
  ]);

  const err = lotsRes.error || limitsRes.error || movementsRes.error;
  if (err) return mapDbErrorToResponse(err);

  let lots = lotsRes.data ?? [];
  if (stateFilter === "en_evaluacion") lots = lots.filter((l) => Number(l.en_evaluacion) > 0);
  if (stateFilter === "liberada_disponible") lots = lots.filter((l) => Number(l.liberada_disponible) > 0);
  if (stateFilter === "descartada") lots = lots.filter((l) => Number(l.descartada) > 0);
  if (stateFilter === "entregada") lots = lots.filter((l) => Number(l.entregada) > 0);

  const limits = (limitsRes.data ?? []) as OperationalLimit[];

  // Totals per mother plant across returned lots
  const motherTotals = new Map<string, number>();
  for (const l of lots) {
    motherTotals.set(
      String(l.mother_plant_id),
      (motherTotals.get(String(l.mother_plant_id)) ?? 0) + Number(l.initial_quantity ?? 0)
    );
  }

  const enrichedLots = lots.map((l) => ({
    ...l,
    limit_evaluation: evaluateOperationalLimit(
      motherTotals.get(String(l.mother_plant_id)) ?? Number(l.initial_quantity ?? 0),
      limits,
      { motherPlantId: String(l.mother_plant_id), geneticId: String(l.genetic_id) }
    ),
  }));

  const summary = enrichedLots.reduce(
    (acc, l) => {
      acc.initial_quantity += Number(l.initial_quantity ?? 0);
      acc.en_evaluacion += Number(l.en_evaluacion ?? 0);
      acc.liberada_disponible += Number(l.liberada_disponible ?? 0);
      acc.descartada += Number(l.descartada ?? 0);
      acc.entregada += Number(l.entregada ?? 0);
      return acc;
    },
    { initial_quantity: 0, en_evaluacion: 0, liberada_disponible: 0, descartada: 0, entregada: 0 }
  );

  return NextResponse.json({
    lots: enrichedLots,
    summary,
    recent_movements: movementsRes.data ?? [],
  });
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

  const parsed = createLotSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_create_seedling_lot", {
    p_code: parsed.data.code,
    p_mother_plant_id: parsed.data.mother_plant_id,
    p_sector_id: parsed.data.sector_id,
    p_initial_quantity: parsed.data.initial_quantity,
    p_occurred_at: parsed.data.occurred_at ?? new Date().toISOString(),
    p_notes: parsed.data.notes ?? null,
    p_idempotency_key: parsed.data.idempotency_key ?? null,
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
