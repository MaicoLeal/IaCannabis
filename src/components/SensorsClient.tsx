"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Camera, Radio, Settings2 } from "lucide-react";
import { formatAsuncionDateTime } from "@/domain/time";
import type { UserRole } from "@/domain/types";

type AnyObj = Record<string, unknown>;

export function SensorsClient({ userRole: _userRole }: { userRole: UserRole }) {
  const [devices, setDevices] = useState<AnyObj[]>([]);
  const [readings, setReadings] = useState<AnyObj[]>([]);
  const [cameras, setCameras] = useState<AnyObj[]>([]);
  const [integrations, setIntegrations] = useState<{
    global_integrations_enabled: boolean;
    configs: AnyObj[];
  }>({ global_integrations_enabled: false, configs: [] });

  const load = useCallback(async () => {
    const [sRes, cRes, iRes] = await Promise.all([
      fetch("/api/sensors", { cache: "no-store" }),
      fetch("/api/cameras", { cache: "no-store" }),
      fetch("/api/integrations", { cache: "no-store" }),
    ]);
    if (sRes.ok) {
      const sj = (await sRes.json()) as { devices: AnyObj[]; readings: AnyObj[] };
      // Never display simulated sensor devices/readings as if they were real installed hardware
      setDevices((sj.devices ?? []).filter((d) => !d.is_simulated));
      setReadings((sj.readings ?? []).filter((r) => !r.is_simulated));
    }
    if (cRes.ok) {
      setCameras(((await cRes.json()) as { cameras: AnyObj[] }).cameras ?? []);
    }
    if (iRes.ok) {
      setIntegrations(await iRes.json());
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Radio className="w-6 h-6 text-emerald-700" />
          Integraciones Futuras (Sensores, Cámaras y Alertas)
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Módulos preparados para la fase de integración con hardware y automatizaciones. No se muestran datos simulados como si fueran equipos instalados.
        </p>
      </div>

      {/* Physical Sensors Section (Only real registered non-simulated hardware) */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">Sensores físicos conectados ({devices.length})</h2>
          <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
            Contrato de ingesta: POST /api/sensors/ingest
          </span>
        </div>

        {devices.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-700">
            <strong>Sin sensores físicos conectados todavía.</strong> La ingesta desacoplada (HTTP / puente MQTT con deduplicación e indicador de dato desactualizado) está lista para cuando se instalen dispositivos reales en los sectores.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {devices.map((d) => {
                const sec = d.sectors as AnyObj | null;
                return (
                  <div
                    key={String(d.id)}
                    className={`p-3.5 rounded-xl border ${
                      d.is_stale ? "bg-amber-50/70 border-amber-300" : "bg-slate-50 border-slate-200"
                    } space-y-1 text-xs sm:text-sm`}
                  >
                    <div className="font-bold text-slate-900">
                      {String(d.device_code)} — {String(d.name)}
                    </div>
                    <div className="text-slate-700">
                      Sector: {String(sec?.code ?? "")} · Medición: {String(d.measurement_type)} ({String(d.unit)}) · Estado:{" "}
                      <strong>{String(d.status)}</strong>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span>Última señal: {formatAsuncionDateTime(String(d.last_seen_at ?? ""))}</span>
                      {Boolean(d.is_stale) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-200 text-amber-950 font-bold">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Dato desactualizado (&gt;{String(d.stale_after_minutes)} min)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {readings.length > 0 && (
              <div className="divide-y divide-slate-100 text-xs">
                {readings.slice(0, 10).map((r) => {
                  const dev = r.sensor_devices as AnyObj | null;
                  return (
                    <div key={String(r.id)} className="py-1.5 flex flex-wrap justify-between gap-2">
                      <span>
                        <strong>{String(dev?.device_code ?? "")}</strong> · {String(r.measurement_type)}:{" "}
                        <strong>
                          {String(r.value)} {String(r.unit)}
                        </strong>{" "}
                        · origen: {String(r.source)}
                      </span>
                      <span className="text-slate-500">{formatAsuncionDateTime(String(r.measured_at))}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>

      {/* Cameras Section (NO IP / NO stream / NO credentials) */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900 flex items-center gap-2">
          <Camera className="w-5 h-5 text-slate-700" />
          Catálogo de Cámaras ({cameras.length})
        </h2>
        <p className="text-xs text-slate-600">
          Solo metadatos de sector y estado. Nunca se almacenan ni exponen direcciones IP, URLs RTSP ni credenciales. Visualización reservada a adaptador autorizado en fase posterior.
        </p>
        {cameras.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-500">Sin cámaras registradas en esta organización.</p>
        ) : (
          <div className="space-y-2">
            {cameras.map((cam) => {
              const sec = cam.sectors as AnyObj | null;
              const viewer = cam.viewer as { message?: string } | null;
              return (
                <div key={String(cam.id)} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm">
                  <div className="font-bold">
                    {String(cam.code)} — {String(cam.name)} ({String(sec?.code ?? "")})
                  </div>
                  <div className="text-slate-600">
                    Estado: <strong>{String(cam.status)}</strong> · Última verificación:{" "}
                    {formatAsuncionDateTime(String(cam.last_checked_at ?? ""))}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">{viewer?.message ?? ""}</div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Integrations Extension Points */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900 flex items-center gap-2">
          <Settings2 className="w-5 h-5 text-slate-700" />
          Puntos de extensión: Alertas, n8n y Reportes
        </h2>
        <div className="text-xs text-slate-600">
          Estado global de envíos externos (`INTEGRATIONS_ENABLED`):{" "}
          <strong className="uppercase">
            {integrations.global_integrations_enabled
              ? "Habilitado"
              : "Desactivado por configuración (sin envíos a terceros)"}
          </strong>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs sm:text-sm">
          {integrations.configs.map((cfg) => (
            <div key={String(cfg.id)} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="font-bold uppercase">{String(cfg.integration_type)}</div>
              <div className="text-xs text-slate-600">
                Estado organización: <strong>{cfg.enabled ? "Activa" : "Desactivada"}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
