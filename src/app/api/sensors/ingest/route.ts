import { NextResponse } from "next/server";
import { sensorIngestSchema } from "@/lib/adapters/sensor-adapter";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { jsonError } from "@/lib/http";

/**
 * Decoupled sensor ingestion endpoint (HTTP / MQTT-to-HTTP bridge contract).
 * Authenticates via x-sensor-token header, resolves device by (organization_code, device_code),
 * and deduplicates via (organization_id, device_id, external_event_id).
 */
export async function POST(request: Request) {
  const expectedToken = process.env.SENSOR_INGEST_SHARED_TOKEN;
  const providedToken = request.headers.get("x-sensor-token");

  if (!expectedToken || providedToken !== expectedToken) {
    return jsonError("Token de ingesta inválido o no configurado.", 401, "UNAUTHORIZED");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = sensorIngestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Payload de sensor inválido.", 400);
  }

  const payload = parsed.data;
  const supabase = createSupabaseServiceClient();

  const { data: org } = await supabase
    .from("organizations")
    .select("id")
    .eq("code", payload.organization_code.trim().toUpperCase())
    .single();

  if (!org) {
    return jsonError("Organización no encontrada.", 404, "NOT_FOUND");
  }

  const { data: device } = await supabase
    .from("sensor_devices")
    .select("id, sector_id, measurement_type, unit, is_simulated")
    .eq("organization_id", org.id)
    .eq("device_code", payload.device_code.trim().toUpperCase())
    .single();

  if (!device) {
    return jsonError("Dispositivo no registrado en la organización.", 404, "NOT_FOUND");
  }

  // Deduplication check
  const { data: existing } = await supabase
    .from("sensor_readings")
    .select("id, measured_at, recorded_at, value, unit")
    .eq("organization_id", org.id)
    .eq("device_id", device.id)
    .eq("external_event_id", payload.external_event_id)
    .maybeSingle();

  if (existing) {
    return NextResponse.json(
      { deduplicated: true, reading: existing },
      { status: 200 }
    );
  }

  const { data: inserted, error: insErr } = await supabase
    .from("sensor_readings")
    .insert({
      organization_id: org.id,
      device_id: device.id,
      sector_id: device.sector_id,
      measurement_type: payload.measurement_type ?? device.measurement_type,
      value: payload.value,
      unit: payload.unit ?? device.unit,
      measured_at: payload.measured_at,
      source: payload.source,
      is_simulated: device.is_simulated || payload.is_simulated,
      external_event_id: payload.external_event_id,
      raw_meta: payload.raw_meta ?? {},
    })
    .select()
    .single();

  if (insErr) {
    if (insErr.code === "23505") {
      return NextResponse.json({ deduplicated: true }, { status: 200 });
    }
    return jsonError(insErr.message, 500);
  }

  await supabase
    .from("sensor_devices")
    .update({ last_seen_at: payload.measured_at, status: "activo" })
    .eq("id", device.id);

  return NextResponse.json({ deduplicated: false, reading: inserted }, { status: 201 });
}
