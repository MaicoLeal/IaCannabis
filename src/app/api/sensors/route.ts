import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { evaluateSensorFreshness } from "@/lib/adapters/sensor-adapter";

const sensorActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("register_device"),
    device_code: z.string().min(2).max(40),
    name: z.string().min(2).max(120),
    sector_id: z.string().uuid(),
    measurement_type: z.string().min(2).max(60),
    unit: z.string().min(1).max(24),
    status: z.enum(["activo", "inactivo", "mantenimiento", "sin_senal"]).default("activo"),
    is_simulated: z.boolean().default(true),
    stale_after_minutes: z.number().int().positive().max(10080).default(60),
  }),
  z.object({
    action: z.literal("record_reading"),
    device_id: z.string().uuid(),
    value: z.number().finite(),
    measured_at: z.string().datetime({ offset: true }).optional(),
    source: z.enum(["manual", "automatico"]).default("manual"),
    is_simulated: z.boolean().default(true),
    external_event_id: z.string().max(128).optional().nullable(),
  }),
]);

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const [devRes, readRes] = await Promise.all([
    ctx.supabase
      .from("sensor_devices")
      .select("*, sectors(code, name, greenhouses(code, name))")
      .order("device_code"),
    ctx.supabase
      .from("sensor_readings")
      .select("*, sensor_devices(device_code, name, is_simulated), sectors(code, name)")
      .order("measured_at", { ascending: false })
      .limit(100),
  ]);

  const err = devRes.error || readRes.error;
  if (err) return mapDbErrorToResponse(err);

  const nowMs = Date.now();
  const devices = (devRes.data ?? []).map((d) => ({
    ...d,
    ...evaluateSensorFreshness(
      { last_seen_at: d.last_seen_at, stale_after_minutes: d.stale_after_minutes },
      nowMs
    ),
  }));

  return NextResponse.json({
    devices,
    readings: readRes.data ?? [],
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

  const parsed = sensorActionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const item = parsed.data;
  if (item.action === "register_device") {
    if (!canPerform(ctx.profile.role, PERMISSIONS.manageSensorsAndCameras)) {
      return jsonError("Solo Administrador puede registrar dispositivos sensores.", 403, "FORBIDDEN");
    }

    const { data, error } = await ctx.supabase
      .from("sensor_devices")
      .insert({
        organization_id: ctx.profile.organization_id,
        device_code: item.device_code.trim().toUpperCase(),
        name: item.name.trim(),
        sector_id: item.sector_id,
        measurement_type: item.measurement_type.trim(),
        unit: item.unit.trim(),
        status: item.status,
        is_simulated: item.is_simulated,
        stale_after_minutes: item.stale_after_minutes,
      })
      .select()
      .single();

    if (error) return mapDbErrorToResponse(error);
    return NextResponse.json({ data }, { status: 201 });
  }

  // record_reading
  if (!canPerform(ctx.profile.role, PERMISSIONS.recordSensorSimulation)) {
    return jsonError("Tu perfil no puede registrar lecturas de sensores.", 403, "FORBIDDEN");
  }

  const { data: device, error: dErr } = await ctx.supabase
    .from("sensor_devices")
    .select("id, organization_id, sector_id, measurement_type, unit, is_simulated")
    .eq("id", item.device_id)
    .single();

  if (dErr || !device) {
    return jsonError("Dispositivo sensor no encontrado en la organización.", 404, "NOT_FOUND");
  }

  const measuredAt = item.measured_at ?? new Date().toISOString();
  const { data: reading, error: rErr } = await ctx.supabase
    .from("sensor_readings")
    .insert({
      organization_id: device.organization_id,
      device_id: device.id,
      sector_id: device.sector_id,
      measurement_type: device.measurement_type,
      value: item.value,
      unit: device.unit,
      measured_at: measuredAt,
      source: item.source,
      is_simulated: device.is_simulated || item.is_simulated,
      external_event_id: item.external_event_id ?? null,
    })
    .select()
    .single();

  if (rErr) return mapDbErrorToResponse(rErr);

  // Update last_seen_at if admin (best effort under RLS)
  if (ctx.profile.role === "admin") {
    await ctx.supabase
      .from("sensor_devices")
      .update({ last_seen_at: measuredAt, status: "activo" })
      .eq("id", device.id);
  }

  return NextResponse.json({ data: reading }, { status: 201 });
}
