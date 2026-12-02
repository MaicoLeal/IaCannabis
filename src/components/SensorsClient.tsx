"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Camera, Radio, Settings2 } from "lucide-react";
import { formatAsuncionDateTime } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

type AnyObj = Record<string, unknown>;

export function SensorsClient({ userRole }: { userRole: UserRole }) {
  const [devices, setDevices] = useState<AnyObj[]>([]);
  const [readings, setReadings] = useState<AnyObj[]>([]);
  const [cameras, setCameras] = useState<AnyObj[]>([]);
  const [integrations, setIntegrations] = useState<{
    global_integrations_enabled: boolean;
    configs: AnyObj[];
  }>({ global_integrations_enabled: false, configs: [] });
  const [msg, setMsg] = useState<string | null>(null);

  const [simDeviceId, setSimDeviceId] = useState("");
  const [simValue, setSimValue] = useState("25.4");

  const load = useCallback(async () => {
    const [sRes, cRes, iRes] = await Promise.all([
      fetch("/api/sensors", { cache: "no-store" }),
      fetch("/api/cameras", { cache: "no-store" }),
      fetch("/api/integrations", { cache: "no-store" }),
    ]);
    if (sRes.ok) {
      const sj = (await sRes.json()) as { devices: AnyObj[]; readings: AnyObj[] };
      setDevices(sj.devices ?? []);
      setReadings(sj.readings ?? []);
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

  async function handleSimulateReading(e: React.FormEvent) {
    e.preventDefault();
    if (!simDeviceId) return;
    setMsg(null);
    const res = await fetch("/api/sensors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "record_reading",
        device_id: simDeviceId,
        value: Number(simValue),
        measured_at: new Date().toISOString(),
        source: "manual",
        is_simulated: true,
        external_event_id: `sim-ui-${Date.now()}`,
      }),
    });
    if (res.ok) {
      setMsg("Lectura marcada como SIMULADA guardada en el servidor.");
      await load();
    } else {
      const j = (await res.json()) as { error?: string };
      setMsg(j.error ?? "Error al registrar lectura.");
    }
  }

  const canSim = canPerform(userRole, PERMISSIONS.recordSensorSimulation);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Radio className="w-6 h-6 text-emerald-700" />
          Sensores, Cámaras e Integraciones (Preparado para Expansión)
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          La ingesta de sensores está desacoplada del panel (`/api/sensors/ingest` con deduplicación). Los sensores de demo están marcados explícitamente como simulados; no se inventan equipos instalados.
        </p>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
          {msg}
        </div>
      )}

      {/* Sensors Section */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">Dispositivos sensores ({devices.length})</h2>
          <span className="text-xs px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 font-semibold">
            Contrato HTTP/MQTT documentado en docs/sensor-ingestion-contract.md
          </span>
        </div>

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
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    {String(d.device_code)} — {String(d.name)}
                  </span>
                  {Boolean(d.is_simulated) && (
                    <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-900 text-[11px] font-bold">
                      SIMULADO (DEMO)
                    </span>
                  )}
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

        {canSim && devices.length > 0 && (
          <form onSubmit={handleSimulateReading} className="pt-2 border-t border-slate-200 flex flex-wrap gap-2 items-center">
            <select
              required
              value={simDeviceId}
              onChange={(e) => setSimDeviceId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
            >
              <option value="">Elegir sensor para lectura simulada...</option>
              {devices.map((d) => (
                <option key={String(d.id)} value={String(d.id)}>
                  {String(d.device_code)} ({String(d.measurement_type)} / {String(d.unit)})
                </option>
              ))}
            </select>
            <input
              type="number"
              step="any"
              required
              value={simValue}
              onChange={(e) => setSimValue(e.target.value)}
              className="w-28 px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
            />
            <button className="px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs sm:text-sm font-semibold">
              Registrar lectura simulada
            </button>
          </form>
        )}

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
                  · origen: {String(r.source)} {Boolean(r.is_simulated) ? "· [SIMULADO]" : ""}
                </span>
                <span className="text-slate-500">{formatAsuncionDateTime(String(r.measured_at))}</span>
              </div>
            );
          })}
        </div>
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
            {integrations.global_integrations_enabled ? "Habilitado" : "Desactivado por configuración (sin envíos a terceros)"}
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
