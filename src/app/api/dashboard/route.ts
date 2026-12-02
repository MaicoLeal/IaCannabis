import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { evaluateOperationalLimit } from "@/domain/balances";
import type { OperationalLimit } from "@/domain/types";

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { supabase } = ctx;

  const [lotsRes, schedRes, limitsRes, delRes, eventsRes] = await Promise.all([
    supabase.from("lot_balances_v").select("*").order("occurred_at", { ascending: false }),
    supabase
      .from("scheduled_activities")
      .select("*, sectors(code, name), greenhouses(code, name)")
      .eq("status", "pendiente")
      .order("scheduled_for", { ascending: true })
      .limit(20),
    supabase.from("operational_limits").select("*").eq("active", true),
    supabase
      .from("deliveries")
      .select("id, code, receipt_reference, occurred_at, status, producers(code, name)")
      .order("occurred_at", { ascending: false })
      .limit(10),
    supabase
      .from("trace_events")
      .select("id, category, event_type, target_type, occurred_at, recorded_at, responsible_name, measurement_value, measurement_unit")
      .order("recorded_at", { ascending: false })
      .limit(10),
  ]);

  const firstErr = lotsRes.error || schedRes.error || limitsRes.error || delRes.error || eventsRes.error;
  if (firstErr) return mapDbErrorToResponse(firstErr);

  const lots = lotsRes.data ?? [];
  const limits = (limitsRes.data ?? []) as OperationalLimit[];

  const totals = lots.reduce(
    (acc, l) => {
      acc.total_lots += 1;
      acc.initial_quantity += Number(l.initial_quantity ?? 0);
      acc.en_evaluacion += Number(l.en_evaluacion ?? 0);
      acc.liberada_disponible += Number(l.liberada_disponible ?? 0);
      acc.descartada += Number(l.descartada ?? 0);
      acc.entregada += Number(l.entregada ?? 0);
      if (Number(l.en_evaluacion ?? 0) > 0) acc.lots_in_evaluation_count += 1;
      if (!l.is_reconciled) acc.unreconciled_count += 1;
      return acc;
    },
    {
      total_lots: 0,
      lots_in_evaluation_count: 0,
      initial_quantity: 0,
      en_evaluacion: 0,
      liberada_disponible: 0,
      descartada: 0,
      entregada: 0,
      unreconciled_count: 0,
    }
  );

  // Totals grouped by mother plant (with optional reference limit evaluation)
  const byMotherMap = new Map<
    string,
    {
      mother_plant_id: string;
      mother_plant_code: string;
      genetic_id: string;
      genetic_code: string;
      genetic_name: string;
      lot_count: number;
      initial_quantity: number;
      en_evaluacion: number;
      liberada_disponible: number;
      descartada: number;
      entregada: number;
    }
  >();

  for (const l of lots) {
    const key = String(l.mother_plant_id);
    const cur = byMotherMap.get(key) ?? {
      mother_plant_id: key,
      mother_plant_code: String(l.mother_plant_code),
      genetic_id: String(l.genetic_id),
      genetic_code: String(l.genetic_code),
      genetic_name: String(l.genetic_name),
      lot_count: 0,
      initial_quantity: 0,
      en_evaluacion: 0,
      liberada_disponible: 0,
      descartada: 0,
      entregada: 0,
    };
    cur.lot_count += 1;
    cur.initial_quantity += Number(l.initial_quantity ?? 0);
    cur.en_evaluacion += Number(l.en_evaluacion ?? 0);
    cur.liberada_disponible += Number(l.liberada_disponible ?? 0);
    cur.descartada += Number(l.descartada ?? 0);
    cur.entregada += Number(l.entregada ?? 0);
    byMotherMap.set(key, cur);
  }

  const totalsByMother = Array.from(byMotherMap.values()).map((row) => ({
    ...row,
    limit_evaluation: evaluateOperationalLimit(row.initial_quantity, limits, {
      motherPlantId: row.mother_plant_id,
      geneticId: row.genetic_id,
    }),
  }));

  return NextResponse.json({
    updated_at_utc: new Date().toISOString(),
    profile: ctx.profile,
    totals,
    lots_in_evaluation: lots.filter((l) => Number(l.en_evaluacion ?? 0) > 0),
    totals_by_mother: totalsByMother,
    pending_activities: schedRes.data ?? [],
    recent_deliveries: delRes.data ?? [],
    recent_events: eventsRes.data ?? [],
  });
}
