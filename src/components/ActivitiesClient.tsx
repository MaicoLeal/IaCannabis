"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, ClipboardCheck, Plus } from "lucide-react";
import { asuncionInputToUtcIso, formatAsuncionDateTime, utcToAsuncionInputValue } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { useOfflineDrafts } from "./OfflineDraftProvider";

type AnyObj = Record<string, unknown>;

export function ActivitiesClient({ userRole }: { userRole: UserRole }) {
  const [tab, setTab] = useState<"realizadas" | "agenda">("realizadas");
  const [events, setEvents] = useState<AnyObj[]>([]);
  const [schedule, setSchedule] = useState<AnyObj[]>([]);
  const [greenhouses, setGreenhouses] = useState<AnyObj[]>([]);
  const [sectors, setSectors] = useState<AnyObj[]>([]);
  const [mothers, setMothers] = useState<AnyObj[]>([]);
  const [lots, setLots] = useState<AnyObj[]>([]);
  const [banner, setBanner] = useState<{ kind: "server" | "pending" | "err"; text: string } | null>(null);

  const { submitMutation } = useOfflineDrafts();

  // Event / measurement form
  const [category, setCategory] = useState<"manejo" | "nutricion" | "inspeccion" | "medicion">("manejo");
  const [eventType, setEventType] = useState("");
  const [targetType, setTargetType] = useState<"greenhouse" | "sector" | "mother_plant" | "lot">(() => {
    if (typeof window === "undefined") return "mother_plant";
    const p = new URLSearchParams(window.location.search).get("target_type");
    if (p === "greenhouse" || p === "sector" || p === "mother_plant" || p === "lot") return p;
    return "mother_plant";
  });
  const [targetId, setTargetId] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("target_id") ?? "";
  });
  const [occurredAt, setOccurredAt] = useState(() => utcToAsuncionInputValue());
  const [measurementValue, setMeasurementValue] = useState("");
  const [measurementUnit, setMeasurementUnit] = useState("");
  const [notes, setNotes] = useState("");

  // Schedule form
  const [schedTitle, setSchedTitle] = useState("");
  const [schedCategory, setSchedCategory] = useState<"manejo" | "nutricion" | "inspeccion" | "medicion">("manejo");
  const [schedEventType, setSchedEventType] = useState("");
  const [schedTargetType, setSchedTargetType] = useState<"greenhouse" | "sector" | "mother_plant" | "lot">("sector");
  const [schedTargetId, setSchedTargetId] = useState("");
  const [schedFor, setSchedFor] = useState(() => utcToAsuncionInputValue());
  const [schedNotes, setSchedNotes] = useState("");

  const load = useCallback(async () => {
    const [evRes, scRes, catRes, mpRes, lotRes] = await Promise.all([
      fetch("/api/events", { cache: "no-store" }),
      fetch("/api/schedule", { cache: "no-store" }),
      fetch("/api/catalogs", { cache: "no-store" }),
      fetch("/api/mothers", { cache: "no-store" }),
      fetch("/api/lots", { cache: "no-store" }),
    ]);
    if (evRes.ok) setEvents(((await evRes.json()) as { events: AnyObj[] }).events ?? []);
    if (scRes.ok) setSchedule(((await scRes.json()) as { activities: AnyObj[] }).activities ?? []);
    if (catRes.ok) {
      const cj = (await catRes.json()) as { greenhouses: AnyObj[]; sectors: AnyObj[] };
      setGreenhouses(cj.greenhouses ?? []);
      setSectors(cj.sectors ?? []);
    }
    if (mpRes.ok) setMothers(((await mpRes.json()) as { mother_plants: AnyObj[] }).mother_plants ?? []);
    if (lotRes.ok) setLots(((await lotRes.json()) as { lots: AnyObj[] }).lots ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function getTargetOptions(tt: string) {
    if (tt === "greenhouse") return greenhouses.map((g) => ({ id: String(g.id), label: `${String(g.code)} — ${String(g.name)}` }));
    if (tt === "sector") return sectors.map((s) => ({ id: String(s.id), label: `${String(s.code)} — ${String(s.name)}` }));
    if (tt === "mother_plant") return mothers.map((m) => ({ id: String(m.id), label: `${String(m.code)} (QR: ${String(m.qr_code)})` }));
    return lots.map((l) => ({ id: String(l.lot_id), label: `${String(l.lot_code)} (Madre ${String(l.mother_plant_code)})` }));
  }

  async function handleRecordEvent(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);

    const payload: Record<string, unknown> = {
      category,
      event_type: eventType.trim(),
      target_type: targetType,
      target_id: targetId,
      occurred_at: asuncionInputToUtcIso(occurredAt),
      measurement_value: measurementValue !== "" ? Number(measurementValue) : null,
      measurement_unit: measurementUnit.trim() || null,
      notes: notes.trim() || null,
      source: "manual",
    };

    const result = await submitMutation({
      kind: "trace_event",
      endpoint: "/api/events",
      payload,
      summary: `[${category}] ${eventType} (${targetType})`,
    });

    if (result.status === "guardado_servidor") {
      setBanner({ kind: "server", text: "Guardado en el servidor: actividad/medición registrada en trazabilidad." });
      setEventType("");
      setMeasurementValue("");
      setMeasurementUnit("");
      setNotes("");
      await load();
    } else if (result.status === "pendiente_sincronizar") {
      setBanner({
        kind: "pending",
        text: "Pendiente de sincronizar: sin conexión, borrador guardado localmente. Se enviará automáticamente al volver internet.",
      });
      setEventType("");
      setNotes("");
    } else {
      setBanner({ kind: "err", text: result.error ?? "No se pudo registrar." });
    }
  }

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: schedTitle,
        category: schedCategory,
        event_type: schedEventType,
        target_type: schedTargetType,
        target_id: schedTargetId,
        scheduled_for: asuncionInputToUtcIso(schedFor),
        notes: schedNotes || null,
      }),
    });
    const j = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner({ kind: "err", text: j.error ?? "Error al programar actividad." });
      return;
    }
    setBanner({ kind: "server", text: "Guardado en el servidor: actividad agregada a la agenda programada." });
    setSchedTitle("");
    setSchedEventType("");
    setSchedNotes("");
    await load();
  }

  async function handleCompleteScheduled(act: AnyObj) {
    setBanner(null);
    const result = await submitMutation({
      kind: "trace_event",
      endpoint: "/api/events",
      payload: {
        category: act.category,
        event_type: act.event_type,
        target_type: act.target_type,
        target_id: act.target_id,
        greenhouse_id: act.greenhouse_id ?? null,
        sector_id: act.sector_id ?? null,
        occurred_at: new Date().toISOString(),
        notes: `Cumplimiento de agenda: ${String(act.title)}`,
        source: "manual",
        scheduled_activity_id: act.id,
      },
      summary: `Cumplir agenda: ${String(act.title)}`,
    });

    if (result.status === "guardado_servidor") {
      setBanner({ kind: "server", text: "Guardado en el servidor: tarea marcada como realizada en el registro inmutable." });
      await load();
    } else if (result.status === "pendiente_sincronizar") {
      setBanner({ kind: "pending", text: "Pendiente de sincronizar: cumplimiento guardado en borrador local." });
    } else {
      setBanner({ kind: "err", text: result.error ?? "No se pudo completar." });
    }
  }

  const canWrite = canPerform(userRole, PERMISSIONS.recordEvent);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-6 h-6 text-emerald-700" />
            Actividades, Mediciones y Agenda
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Actividades programadas separadas de las efectivamente realizadas. Se conserva fecha/hora del evento distinta a la del registro.
          </p>
        </div>

        <div className="flex rounded-xl border border-slate-300 overflow-hidden bg-white">
          <button
            type="button"
            onClick={() => setTab("realizadas")}
            className={`px-3.5 py-2 text-xs sm:text-sm font-semibold ${
              tab === "realizadas" ? "bg-[#146c43] text-white" : "text-slate-700 hover:bg-slate-50"
            }`}
          >
            Realizadas y Mediciones ({events.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("agenda")}
            className={`px-3.5 py-2 text-xs sm:text-sm font-semibold ${
              tab === "agenda" ? "bg-[#146c43] text-white" : "text-slate-700 hover:bg-slate-50"
            }`}
          >
            Agenda Programada ({schedule.filter((s) => s.status === "pendiente").length} pend.)
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-xl text-sm border font-medium ${
            banner.kind === "server"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : banner.kind === "pending"
                ? "bg-amber-50 border-amber-300 text-amber-950"
                : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      {tab === "realizadas" ? (
        <div className="space-y-5">
          {canWrite && (
            <form
              onSubmit={handleRecordEvent}
              className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3"
            >
              <h2 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-emerald-700" />
                Registrar actividad realizada o medición
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="manejo">Manejo</option>
                  <option value="nutricion">Nutrición</option>
                  <option value="inspeccion">Inspección</option>
                  <option value="medicion">Medición</option>
                </select>
                <input
                  required
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value)}
                  placeholder="Tipo (ej. Riego, Poda, pH, CE, Temp.)"
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="datetime-local"
                  required
                  value={occurredAt}
                  onChange={(e) => setOccurredAt(e.target.value)}
                  title="Fecha y hora en que ocurrió el evento (America/Asuncion)"
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={targetType}
                  onChange={(e) => {
                    setTargetType(e.target.value as typeof targetType);
                    setTargetId("");
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="mother_plant">Objetivo: Planta madre</option>
                  <option value="lot">Objetivo: Lote</option>
                  <option value="sector">Objetivo: Sector</option>
                  <option value="greenhouse">Objetivo: Invernadero</option>
                </select>
                <select
                  required
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="">Seleccionar objetivo...</option>
                  {getTargetOptions(targetType).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="any"
                    value={measurementValue}
                    onChange={(e) => setMeasurementValue(e.target.value)}
                    placeholder="Valor (si aplica)"
                    className="w-1/2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    value={measurementUnit}
                    onChange={(e) => setMeasurementUnit(e.target.value)}
                    placeholder="Unidad (°C, pH...)"
                    className="w-1/2 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observaciones de campo..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white text-sm font-semibold"
              >
                Registrar evento / medición
              </button>
            </form>
          )}

          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900">Historial inmutable de eventos y mediciones</h2>
            <div className="divide-y divide-slate-100">
              {events.map((ev) => (
                <div key={String(ev.id)} className="py-3 flex flex-wrap justify-between gap-2 text-xs sm:text-sm">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold uppercase text-[11px]">
                        {String(ev.category)}
                      </span>
                      <span className="font-bold text-slate-900">{String(ev.event_type)}</span>
                      {ev.measurement_value !== null && ev.measurement_value !== undefined && (
                        <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-bold text-xs">
                          {String(ev.measurement_value)} {String(ev.measurement_unit ?? "")}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[11px] font-medium">
                        Guardado en el servidor
                      </span>
                    </div>
                    {Boolean(ev.notes) && <div className="text-slate-700">{String(ev.notes)}</div>}
                    <div className="text-xs text-slate-500">
                      Objetivo: {String(ev.target_type)} · Responsable: {String(ev.responsible_name ?? "—")} · Origen: {String(ev.source)}
                    </div>
                  </div>
                  <div className="text-right text-xs text-slate-600">
                    <div>
                      <strong>Evento:</strong> {formatAsuncionDateTime(String(ev.occurred_at))}
                    </div>
                    <div>
                      <strong>Registro:</strong> {formatAsuncionDateTime(String(ev.recorded_at))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-5">
          {canWrite && (
            <form
              onSubmit={handleCreateSchedule}
              className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3"
            >
              <h2 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4 text-emerald-700" />
                Programar nueva actividad en agenda
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <input
                  required
                  value={schedTitle}
                  onChange={(e) => setSchedTitle(e.target.value)}
                  placeholder="Título de la actividad programada"
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={schedCategory}
                  onChange={(e) => setSchedCategory(e.target.value as typeof schedCategory)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="manejo">Manejo</option>
                  <option value="nutricion">Nutrición</option>
                  <option value="inspeccion">Inspección</option>
                  <option value="medicion">Medición</option>
                </select>
                <input
                  required
                  value={schedEventType}
                  onChange={(e) => setSchedEventType(e.target.value)}
                  placeholder="Tipo (ej. Riego, Inspección visual)"
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={schedTargetType}
                  onChange={(e) => {
                    setSchedTargetType(e.target.value as typeof schedTargetType);
                    setSchedTargetId("");
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="sector">Sector</option>
                  <option value="greenhouse">Invernadero</option>
                  <option value="mother_plant">Planta madre</option>
                  <option value="lot">Lote</option>
                </select>
                <select
                  required
                  value={schedTargetId}
                  onChange={(e) => setSchedTargetId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="">Seleccionar objetivo...</option>
                  {getTargetOptions(schedTargetType).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="datetime-local"
                  required
                  value={schedFor}
                  onChange={(e) => setSchedFor(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <input
                value={schedNotes}
                onChange={(e) => setSchedNotes(e.target.value)}
                placeholder="Indicaciones (opcional)"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
              >
                Programar actividad
              </button>
            </form>
          )}

          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-2">
            <h2 className="font-bold text-slate-900">Agenda programada (separada de registros realizados)</h2>
            <div className="divide-y divide-slate-100">
              {schedule.map((act) => (
                <div key={String(act.id)} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                  <div>
                    <div className="font-bold text-slate-900">{String(act.title)}</div>
                    <div className="text-xs text-slate-600">
                      {String(act.category)} · {String(act.event_type)} · Programada para:{" "}
                      <strong>{formatAsuncionDateTime(String(act.scheduled_for))}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                        act.status === "realizada"
                          ? "bg-emerald-100 text-emerald-900"
                          : act.status === "cancelada"
                            ? "bg-slate-200 text-slate-700"
                            : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {String(act.status)}
                    </span>
                    {act.status === "pendiente" && canWrite && (
                      <button
                        type="button"
                        onClick={() => void handleCompleteScheduled(act)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold hover:bg-[#0e5132]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Marcar realizada
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
