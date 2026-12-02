import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";

const createEventSchema = z.object({
  category: z.enum(["manejo", "nutricion", "inspeccion", "medicion"]),
  event_type: z.string().min(2, "Indique el tipo de tarea o medición.").max(120),
  target_type: z.enum(["greenhouse", "sector", "mother_plant", "lot"]),
  target_id: z.string().uuid("Objetivo inválido."),
  occurred_at: z.string().datetime({ offset: true }),
  greenhouse_id: z.string().uuid().optional().nullable(),
  sector_id: z.string().uuid().optional().nullable(),
  measurement_value: z.number().finite().optional().nullable(),
  measurement_unit: z.string().max(40).optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  source: z.enum(["manual", "automatico"]).default("manual"),
  scheduled_activity_id: z.string().uuid().optional().nullable(),
  corrects_event_id: z.string().uuid().optional().nullable(),
  correction_reason: z.string().max(400).optional().nullable(),
  idempotency_key: z.string().max(128).optional().nullable(),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { searchParams } = new URL(request.url);
  const targetType = searchParams.get("target_type");
  const targetId = searchParams.get("target_id");
  const category = searchParams.get("category");

  let query = ctx.supabase
    .from("trace_events")
    .select("*, greenhouses(code, name), sectors(code, name)")
    .order("occurred_at", { ascending: false })
    .limit(150);

  if (targetType) query = query.eq("target_type", targetType);
  if (targetId) query = query.eq("target_id", targetId);
  if (category) query = query.eq("category", category);

  const { data, error } = await query;
  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ events: data ?? [] });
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

  const parsed = createEventSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos del evento inválidos.", 400);
  }

  if (
    parsed.data.measurement_value !== null &&
    parsed.data.measurement_value !== undefined &&
    (!parsed.data.measurement_unit || parsed.data.measurement_unit.trim().length === 0)
  ) {
    return jsonError("Si registra un valor numérico, debe indicar la unidad de medida.", 400);
  }

  const { data, error } = await ctx.supabase.rpc("rpc_record_trace_event", {
    p_category: parsed.data.category,
    p_event_type: parsed.data.event_type,
    p_target_type: parsed.data.target_type,
    p_target_id: parsed.data.target_id,
    p_occurred_at: parsed.data.occurred_at,
    p_greenhouse_id: parsed.data.greenhouse_id ?? null,
    p_sector_id: parsed.data.sector_id ?? null,
    p_measurement_value: parsed.data.measurement_value ?? null,
    p_measurement_unit: parsed.data.measurement_unit ?? null,
    p_notes: parsed.data.notes ?? null,
    p_source: parsed.data.source,
    p_scheduled_activity_id: parsed.data.scheduled_activity_id ?? null,
    p_corrects_event_id: parsed.data.corrects_event_id ?? null,
    p_correction_reason: parsed.data.correction_reason ?? null,
    p_idempotency_key: parsed.data.idempotency_key ?? null,
  });

  if (error) return mapDbErrorToResponse(error);
  const status = data?.idempotent_replay ? 200 : 201;
  return NextResponse.json({ data }, { status });
}
