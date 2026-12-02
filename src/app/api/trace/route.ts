import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { normalizeTraceCode } from "@/domain/qr";
import { evaluateOperationalLimit } from "@/domain/balances";
import type { OperationalLimit } from "@/domain/types";

/**
 * Bidirectional traceability resolver:
 * Search by QR or code of a mother_plant, seedling_lot, or delivery.
 * - From mother_plant -> forward to all lots, movements, events, and deliveries.
 * - From lot -> backward to mother_plant & genetics AND forward to movements, events, and deliveries.
 * - From delivery -> backward to every delivery_item, lot, mother_plant, genetics, and related events.
 */
export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { searchParams } = new URL(request.url);
  const rawCode = searchParams.get("code") ?? "";
  if (!rawCode.trim()) {
    return jsonError("Indique un código o QR para buscar.", 400);
  }

  const code = normalizeTraceCode(rawCode);
  const { supabase } = ctx;

  // 1. Try Mother Plant (by code or qr_code)
  const { data: mother, error: mErr } = await supabase
    .from("mother_plants")
    .select("*, genetics(*), sectors(*, greenhouses(*))")
    .or(`code.eq.${code},qr_code.eq.${code}`)
    .maybeSingle();

  if (mErr) return mapDbErrorToResponse(mErr);

  if (mother) {
    const [historyRes, lotsRes, eventsRes, limitsRes] = await Promise.all([
      supabase
        .from("mother_plant_history")
        .select("*, prev_sector:sectors!mother_plant_history_previous_sector_id_fkey(code, name), next_sector:sectors!mother_plant_history_new_sector_id_fkey(code, name), recorder:profiles!mother_plant_history_recorded_by_fkey(full_name)")
        .eq("mother_plant_id", mother.id)
        .order("occurred_at", { ascending: true }),
      supabase
        .from("lot_balances_v")
        .select("*")
        .eq("mother_plant_id", mother.id)
        .order("occurred_at", { ascending: true }),
      supabase
        .from("trace_events")
        .select("*, sectors(code, name), greenhouses(code, name)")
        .eq("target_type", "mother_plant")
        .eq("target_id", mother.id)
        .order("occurred_at", { ascending: true }),
      supabase.from("operational_limits").select("*").eq("active", true),
    ]);

    const lotIds = (lotsRes.data ?? []).map((l) => l.lot_id as string);
    let deliveries: unknown[] = [];
    let lotEvents: unknown[] = [];
    let lotMovements: unknown[] = [];

    if (lotIds.length > 0) {
      const [delItemsRes, lEvRes, lMovRes] = await Promise.all([
        supabase
          .from("delivery_items")
          .select("*, deliveries(*, producers(*), responsible:profiles!deliveries_responsible_profile_id_fkey(full_name)), seedling_lots(id, code, qr_code)")
          .in("lot_id", lotIds),
        supabase
          .from("trace_events")
          .select("*, sectors(code, name), greenhouses(code, name)")
          .eq("target_type", "lot")
          .in("target_id", lotIds)
          .order("occurred_at", { ascending: true }),
        supabase
          .from("lot_movements")
          .select("*, creator:profiles!lot_movements_created_by_fkey(full_name)")
          .in("lot_id", lotIds)
          .order("occurred_at", { ascending: true }),
      ]);
      deliveries = delItemsRes.data ?? [];
      lotEvents = lEvRes.data ?? [];
      lotMovements = lMovRes.data ?? [];
    }

    const totalInitial = (lotsRes.data ?? []).reduce(
      (sum, l) => sum + Number(l.initial_quantity ?? 0),
      0
    );

    return NextResponse.json({
      entity_type: "mother_plant",
      code: mother.code,
      qr_code: mother.qr_code,
      mother_plant: mother,
      history: historyRes.data ?? [],
      lots: lotsRes.data ?? [],
      lot_movements: lotMovements,
      delivery_items: deliveries,
      events: [...(eventsRes.data ?? []), ...lotEvents],
      limit_evaluation: evaluateOperationalLimit(
        totalInitial,
        (limitsRes.data ?? []) as OperationalLimit[],
        { motherPlantId: mother.id, geneticId: mother.genetic_id }
      ),
    });
  }

  // 2. Try Seedling Lot (by code or qr_code)
  const { data: lot, error: lErr } = await supabase
    .from("lot_balances_v")
    .select("*")
    .or(`lot_code.eq.${code},lot_qr_code.eq.${code}`)
    .maybeSingle();

  if (lErr) return mapDbErrorToResponse(lErr);

  if (lot) {
    const [motherRes, movementsRes, delItemsRes, eventsRes, motherEventsRes, limitsRes, retEventsRes] =
      await Promise.all([
        supabase
          .from("mother_plants")
          .select("*, genetics(*), sectors(*, greenhouses(*))")
          .eq("id", lot.mother_plant_id)
          .single(),
        supabase
          .from("lot_movements")
          .select("*, creator:profiles!lot_movements_created_by_fkey(full_name)")
          .eq("lot_id", lot.lot_id)
          .order("occurred_at", { ascending: true }),
        supabase
          .from("delivery_items")
          .select("*, deliveries(*, producers(*), responsible:profiles!deliveries_responsible_profile_id_fkey(full_name))")
          .eq("lot_id", lot.lot_id),
        supabase
          .from("trace_events")
          .select("*, sectors(code, name), greenhouses(code, name)")
          .eq("target_type", "lot")
          .eq("target_id", lot.lot_id)
          .order("occurred_at", { ascending: true }),
        supabase
          .from("trace_events")
          .select("*, sectors(code, name), greenhouses(code, name)")
          .eq("target_type", "mother_plant")
          .eq("target_id", lot.mother_plant_id)
          .order("occurred_at", { ascending: true }),
        supabase.from("operational_limits").select("*").eq("active", true),
        supabase
          .from("lot_retention_events")
          .select("*, actor:profiles!lot_retention_events_actor_id_fkey(full_name)")
          .eq("lot_id", lot.lot_id)
          .order("occurred_at", { ascending: false }),
      ]);

    return NextResponse.json({
      entity_type: "lot",
      code: lot.lot_code,
      qr_code: lot.lot_qr_code,
      lot,
      mother_plant: motherRes.data,
      movements: movementsRes.data ?? [],
      delivery_items: delItemsRes.data ?? [],
      retention_events: retEventsRes.data ?? [],
      events: eventsRes.data ?? [],
      mother_events: motherEventsRes.data ?? [],
      limit_evaluation: evaluateOperationalLimit(
        Number(lot.initial_quantity ?? 0),
        (limitsRes.data ?? []) as OperationalLimit[],
        { motherPlantId: lot.mother_plant_id, geneticId: lot.genetic_id }
      ),
    });
  }

  // 3. Try Delivery (by code or qr_code)
  const { data: delivery, error: dErr } = await supabase
    .from("deliveries")
    .select(`
      *,
      producers(*),
      responsible:profiles!deliveries_responsible_profile_id_fkey(id, full_name, role)
    `)
    .or(`code.eq.${code},qr_code.eq.${code}`)
    .maybeSingle();

  if (dErr) return mapDbErrorToResponse(dErr);

  if (delivery) {
    const { data: items, error: diErr } = await supabase
      .from("delivery_items")
      .select(`
        *,
        seedling_lots(
          id, code, qr_code, initial_quantity, occurred_at,
          sectors(id, code, name, greenhouses(id, code, name)),
          mother_plants(
            id, code, qr_code, status, registered_at,
            genetics(id, code, name, documentary_origin),
            sectors(id, code, name, greenhouses(id, code, name))
          )
        )
      `)
      .eq("delivery_id", delivery.id);

    if (diErr) return mapDbErrorToResponse(diErr);

    const lotIds = (items ?? []).map((i) => i.lot_id as string);
    const motherIds = Array.from(
      new Set(
        (items ?? [])
          .map((i) => {
            const lotRel = Array.isArray(i.seedling_lots) ? i.seedling_lots[0] : i.seedling_lots;
            const mpRel = Array.isArray(lotRel?.mother_plants)
              ? lotRel.mother_plants[0]
              : lotRel?.mother_plants;
            return mpRel?.id as string | undefined;
          })
          .filter(Boolean)
      )
    ) as string[];

    const [lotMovRes, lotEvRes, motherEvRes] = await Promise.all([
      lotIds.length > 0
        ? supabase
            .from("lot_movements")
            .select("*, creator:profiles!lot_movements_created_by_fkey(full_name)")
            .in("lot_id", lotIds)
            .order("occurred_at", { ascending: true })
        : Promise.resolve({ data: [] }),
      lotIds.length > 0
        ? supabase
            .from("trace_events")
            .select("*, sectors(code, name), greenhouses(code, name)")
            .eq("target_type", "lot")
            .in("target_id", lotIds)
            .order("occurred_at", { ascending: true })
        : Promise.resolve({ data: [] }),
      motherIds.length > 0
        ? supabase
            .from("trace_events")
            .select("*, sectors(code, name), greenhouses(code, name)")
            .eq("target_type", "mother_plant")
            .in("target_id", motherIds)
            .order("occurred_at", { ascending: true })
        : Promise.resolve({ data: [] }),
    ]);

    return NextResponse.json({
      entity_type: "delivery",
      code: delivery.code,
      qr_code: delivery.qr_code,
      delivery,
      items: items ?? [],
      lot_movements: lotMovRes.data ?? [],
      events: [...(motherEvRes.data ?? []), ...(lotEvRes.data ?? [])],
    });
  }

  return jsonError(`No se encontró ninguna planta madre, lote ni entrega con código '${code}'.`, 404, "NOT_FOUND");
}
