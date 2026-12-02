import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { evaluateOperationalLimit } from "@/domain/balances";
import type { OperationalLimit } from "@/domain/types";

const createMotherSchema = z.object({
  code: z.string().min(2, "El código es obligatorio.").max(40),
  genetic_id: z.string().uuid("Genética inválida."),
  sector_id: z.string().uuid("Sector inválido."),
  registered_at: z.string().datetime({ offset: true }).optional(),
  status: z.enum(["activa", "en_cuarentena", "inactiva", "descartada"]).default("activa"),
  notes: z.string().max(600).optional().nullable(),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const [mothersRes, historyRes, lotsRes, limitsRes] = await Promise.all([
    ctx.supabase
      .from("mother_plants")
      .select("*, genetics(id, code, name, documentary_origin), sectors(id, code, name, greenhouses(id, code, name))")
      .order("created_at", { ascending: false }),
    ctx.supabase
      .from("mother_plant_history")
      .select("*, prev_sector:sectors!mother_plant_history_previous_sector_id_fkey(code, name), next_sector:sectors!mother_plant_history_new_sector_id_fkey(code, name), recorder:profiles!mother_plant_history_recorded_by_fkey(full_name)")
      .order("occurred_at", { ascending: false })
      .limit(100),
    ctx.supabase.from("lot_balances_v").select("mother_plant_id, initial_quantity, en_evaluacion, liberada_disponible, descartada, entregada"),
    ctx.supabase.from("operational_limits").select("*").eq("active", true),
  ]);

  const err = mothersRes.error || historyRes.error || lotsRes.error || limitsRes.error;
  if (err) return mapDbErrorToResponse(err);

  const limits = (limitsRes.data ?? []) as OperationalLimit[];
  const lotsByMother = new Map<string, { lot_count: number; total_initial: number; total_delivered: number }>();
  for (const l of lotsRes.data ?? []) {
    const k = String(l.mother_plant_id);
    const cur = lotsByMother.get(k) ?? { lot_count: 0, total_initial: 0, total_delivered: 0 };
    cur.lot_count += 1;
    cur.total_initial += Number(l.initial_quantity ?? 0);
    cur.total_delivered += Number(l.entregada ?? 0);
    lotsByMother.set(k, cur);
  }

  const mothers = (mothersRes.data ?? []).map((mp) => {
    const stats = lotsByMother.get(mp.id) ?? { lot_count: 0, total_initial: 0, total_delivered: 0 };
    return {
      ...mp,
      stats,
      limit_evaluation: evaluateOperationalLimit(stats.total_initial, limits, {
        motherPlantId: mp.id,
        geneticId: mp.genetic_id,
      }),
    };
  });

  return NextResponse.json({
    mother_plants: mothers,
    recent_history: historyRes.data ?? [],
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

  const parsed = createMotherSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_create_mother_plant", {
    p_code: parsed.data.code,
    p_genetic_id: parsed.data.genetic_id,
    p_sector_id: parsed.data.sector_id,
    p_registered_at: parsed.data.registered_at ?? new Date().toISOString(),
    p_status: parsed.data.status,
    p_notes: parsed.data.notes ?? null,
  });

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
