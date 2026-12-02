"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sprout,
  Truck,
} from "lucide-react";
import { formatAsuncionDateTime } from "@/domain/time";
import { useOfflineDrafts } from "./OfflineDraftProvider";

interface DashboardData {
  updated_at_utc: string;
  totals: {
    total_lots: number;
    lots_in_evaluation_count: number;
    initial_quantity: number;
    en_evaluacion: number;
    liberada_disponible: number;
    descartada: number;
    entregada: number;
    unreconciled_count: number;
  };
  lots_in_evaluation: Array<{
    lot_id: string;
    lot_code: string;
    mother_plant_code: string;
    genetic_code: string;
    genetic_name: string;
    en_evaluacion: number;
    liberada_disponible: number;
    occurred_at: string;
  }>;
  totals_by_mother: Array<{
    mother_plant_id: string;
    mother_plant_code: string;
    genetic_code: string;
    genetic_name: string;
    lot_count: number;
    initial_quantity: number;
    en_evaluacion: number;
    liberada_disponible: number;
    descartada: number;
    entregada: number;
    limit_evaluation: {
      configured: boolean;
      displayText: string;
      exceedsReference: boolean;
    };
  }>;
  pending_activities: Array<{
    id: string;
    title: string;
    category: string;
    event_type: string;
    scheduled_for: string;
    sectors?: { code: string; name: string } | null;
  }>;
  recent_deliveries: Array<{
    id: string;
    code: string;
    receipt_reference: string;
    occurred_at: string;
    status: string;
    producers?: { code: string; name: string } | null;
  }>;
}

export function DashboardClient() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { drafts, isOnline, syncing, syncAllAuto, confirmSingleDraftOnline, discardDraft } =
    useOfflineDrafts();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (!res.ok) throw new Error("No se pudo cargar el panel.");
      const json = (await res.json()) as DashboardData;
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de conexión.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Panel de Trazabilidad del Vivero
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 flex items-center gap-1.5 mt-0.5">
            <Clock className="w-4 h-4 text-emerald-700" />
            Última actualización:{" "}
            <strong>{data ? formatAsuncionDateTime(data.updated_at_utc) : "Cargando..."}</strong>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-sm font-medium hover:bg-slate-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </button>
      </div>

      {/* Offline / Pending Drafts Tray */}
      {drafts.length > 0 && (
        <section className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-amber-950 text-sm sm:text-base flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-700" />
              Borradores locales del operador ({drafts.length})
            </h2>
            <button
              type="button"
              onClick={() => void syncAllAuto()}
              disabled={!isOnline || syncing}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {syncing ? "Sincronizando..." : "Reintentar sincronización"}
            </button>
          </div>
          <div className="space-y-2">
            {drafts.map((d) => (
              <div
                key={d.id}
                className="bg-white rounded-xl border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900">{d.summary}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        d.status === "guardado_servidor"
                          ? "bg-emerald-100 text-emerald-800"
                          : d.status === "error_validacion"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {d.status === "guardado_servidor"
                        ? "Guardado en el servidor"
                        : d.status === "error_validacion"
                          ? "Rechazado en validación"
                          : "Pendiente de sincronizar"}
                    </span>
                    {d.onlineOnly && d.status !== "guardado_servidor" && (
                      <span className="text-[11px] text-amber-800">
                        Requiere confirmación en línea
                      </span>
                    )}
                    {d.lastError && <span className="text-[11px] text-red-700">{d.lastError}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {d.status !== "guardado_servidor" && (
                    <button
                      type="button"
                      disabled={!isOnline || syncing}
                      onClick={() => void confirmSingleDraftOnline(d.id)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Confirmar en línea
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => discardDraft(d.id)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 text-xs"
                  >
                    Quitar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}

      {data && (
        <>
          {/* 4 Distinct Quantitative States */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl border border-amber-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-amber-700 uppercase">En evaluación</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
                {data.totals.en_evaluacion.toLocaleString("es-PY")}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {data.totals.lots_in_evaluation_count} lote(s) con saldo pendiente
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-emerald-700 uppercase">
                Liberada disponible
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold text-emerald-900 mt-1">
                {data.totals.liberada_disponible.toLocaleString("es-PY")}
              </div>
              <div className="text-xs text-slate-500 mt-1">Lista para expedición</div>
            </div>

            <div className="bg-white rounded-2xl border border-rose-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-rose-700 uppercase">Descartada</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-rose-900 mt-1">
                {data.totals.descartada.toLocaleString("es-PY")}
              </div>
              <div className="text-xs text-slate-500 mt-1">Con motivo registrado</div>
            </div>

            <div className="bg-white rounded-2xl border border-sky-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-sky-700 uppercase">Entregada</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-sky-900 mt-1">
                {data.totals.entregada.toLocaleString("es-PY")}
              </div>
              <div className="text-xs text-slate-500 mt-1">Con comprobante y productor</div>
            </div>
          </section>

          {/* Reconciliation Indicator */}
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>
                Reconciliación de saldos:{" "}
                <strong>
                  {data.totals.unreconciled_count === 0
                    ? `100% cuadrada (${data.totals.total_lots} lotes)`
                    : `${data.totals.unreconciled_count} lote(s) con diferencia`}
                </strong>
              </span>
            </div>
            <div className="text-slate-600">
              Entrada acumulada: <strong>{data.totals.initial_quantity.toLocaleString("es-PY")}</strong> plantines
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            {/* Lots in evaluation */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-slate-900 flex items-center gap-2">
                  <Boxes className="w-5 h-5 text-amber-600" />
                  Lotes en evaluación
                </h2>
                <Link href="/lotes" className="text-xs font-semibold text-emerald-700 hover:underline">
                  Ver todos →
                </Link>
              </div>
              {data.lots_in_evaluation.length === 0 ? (
                <p className="text-sm text-slate-500">No hay lotes pendientes de evaluación.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.lots_in_evaluation.map((l) => (
                    <div key={l.lot_id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <Link
                          href={`/q/${encodeURIComponent(l.lot_code)}`}
                          className="font-semibold text-sm text-emerald-800 hover:underline"
                        >
                          {l.lot_code}
                        </Link>
                        <div className="text-xs text-slate-600">
                          Madre {l.mother_plant_code} · {l.genetic_code} ({l.genetic_name})
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                          {l.en_evaluacion} en eval.
                        </span>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {l.liberada_disponible} lib. disp.
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Pending Scheduled Activities */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-slate-900 flex items-center gap-2">
                  <CalendarClock className="w-5 h-5 text-emerald-700" />
                  Actividades programadas pendientes
                </h2>
                <Link
                  href="/actividades"
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  Ir a agenda →
                </Link>
              </div>
              {data.pending_activities.length === 0 ? (
                <p className="text-sm text-slate-500">Sin actividades pendientes en la agenda.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.pending_activities.map((act) => (
                    <div key={act.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900">{act.title}</div>
                        <div className="text-xs text-slate-600">
                          {act.category} · {act.event_type}
                          {act.sectors ? ` · ${act.sectors.code}` : ""}
                        </div>
                      </div>
                      <div className="text-xs text-slate-600 whitespace-nowrap">
                        {formatAsuncionDateTime(act.scheduled_for)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Totals by Mother Plant + Operational Limits */}
          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 flex items-center gap-2">
                <Sprout className="w-5 h-5 text-emerald-700" />
                Totales por planta madre y límite referencial
              </h2>
              <Link href="/madres" className="text-xs font-semibold text-emerald-700 hover:underline">
                Ver plantas madre →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Planta Madre</th>
                    <th className="py-2 px-3">Genética</th>
                    <th className="py-2 px-3 text-right">Lotes</th>
                    <th className="py-2 px-3 text-right">Conteo real</th>
                    <th className="py-2 px-3 text-right">Eval. / Lib. / Ent.</th>
                    <th className="py-2 px-3">Límite referencial</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.totals_by_mother.map((m) => (
                    <tr key={m.mother_plant_id}>
                      <td className="py-2.5 px-3 font-semibold">
                        <Link
                          href={`/q/${encodeURIComponent(m.mother_plant_code)}`}
                          className="text-emerald-800 hover:underline"
                        >
                          {m.mother_plant_code}
                        </Link>
                      </td>
                      <td className="py-2.5 px-3">
                        {m.genetic_code} — {m.genetic_name}
                      </td>
                      <td className="py-2.5 px-3 text-right">{m.lot_count}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{m.initial_quantity}</td>
                      <td className="py-2.5 px-3 text-right">
                        {m.en_evaluacion} / {m.liberada_disponible} / {m.entregada}
                      </td>
                      <td className="py-2.5 px-3">
                        {m.limit_evaluation.configured ? (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                              m.limit_evaluation.exceedsReference
                                ? "bg-amber-100 text-amber-900"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {m.limit_evaluation.displayText}
                          </span>
                        ) : (
                          <span className="text-slate-500 italic">Sin límite configurado</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Deliveries */}
          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 flex items-center gap-2">
                <Truck className="w-5 h-5 text-sky-700" />
                Últimas entregas registradas
              </h2>
              <Link href="/entregas" className="text-xs font-semibold text-emerald-700 hover:underline">
                Expedición →
              </Link>
            </div>
            {data.recent_deliveries.length === 0 ? (
              <p className="text-sm text-slate-500">Aún no hay entregas registradas.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.recent_deliveries.map((d) => (
                  <div key={d.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <Link
                        href={`/q/${encodeURIComponent(d.code)}`}
                        className="font-semibold text-emerald-800 hover:underline"
                      >
                        {d.code}
                      </Link>{" "}
                      · Comprobante: <strong>{d.receipt_reference}</strong>
                      <div className="text-xs text-slate-600">
                        Productor: {d.producers?.name ?? "—"} ({d.producers?.code ?? ""})
                      </div>
                    </div>
                    <div className="text-xs text-slate-600">{formatAsuncionDateTime(d.occurred_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
