import { z } from "zod";

/**
 * Documented ingestion contract for external HTTP / MQTT bridge adapters.
 * Decoupled from the dashboard UI.
 */
export const sensorIngestSchema = z.object({
  organization_code: z.string().min(2).max(64),
  device_code: z.string().min(2).max(64),
  measurement_type: z.string().min(1).max(64).optional(),
  value: z.number().finite(),
  unit: z.string().min(1).max(32).optional(),
  measured_at: z.string().datetime({ offset: true }),
  source: z.enum(["manual", "automatico"]).default("automatico"),
  is_simulated: z.boolean().default(false),
  external_event_id: z.string().min(1).max(128),
  raw_meta: z.record(z.unknown()).optional(),
});

export type SensorIngestPayload = z.infer<typeof sensorIngestSchema>;

export interface SensorDeviceWithFreshness {
  id: string;
  device_code: string;
  name: string;
  sector_id: string;
  sector_code?: string;
  sector_name?: string;
  measurement_type: string;
  unit: string;
  status: "activo" | "inactivo" | "mantenimiento" | "sin_senal";
  is_simulated: boolean;
  stale_after_minutes: number;
  last_seen_at: string | null;
  is_stale: boolean;
  minutes_since_last_reading: number | null;
}

export function evaluateSensorFreshness(
  device: {
    last_seen_at: string | null;
    stale_after_minutes: number;
  },
  nowMs: number = Date.now()
): { is_stale: boolean; minutes_since_last_reading: number | null } {
  if (!device.last_seen_at) {
    return { is_stale: true, minutes_since_last_reading: null };
  }
  const seenMs = new Date(device.last_seen_at).getTime();
  if (Number.isNaN(seenMs)) {
    return { is_stale: true, minutes_since_last_reading: null };
  }
  const diffMinutes = Math.max(0, Math.round((nowMs - seenMs) / 60000));
  return {
    is_stale: diffMinutes > device.stale_after_minutes,
    minutes_since_last_reading: diffMinutes,
  };
}
