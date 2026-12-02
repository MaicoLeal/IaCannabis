"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, Lock, Printer, QrCode, Search, ShieldAlert, Unlock } from "lucide-react";
import { formatAsuncionDateTime } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

type AnyObj = Record<string, unknown>;

export function TraceabilityClient({
  initialCode = "",
  userRole = "consulta",
}: {
  initialCode?: string;
  userRole?: UserRole;
}) {
  const [query, setQuery] = useState(initialCode);
  const [result, setResult] = useState<AnyObj | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Lot retention form state (on lot ficha)
  const [showRetentionForm, setShowRetentionForm] = useState(false);
  const [retentionReason, setRetentionReason] = useState("");
  const [retentionBusy, setRetentionBusy] = useState(false);

  // Delivery receipt form state (on lot ficha)
  const [receiptTargetItem, setReceiptTargetItem] = useState<{
    deliveryId: string;
    deliveryItemId: string;
    dispatchedQty: number;
  } | null>(null);
  const [receivedQtyInput, setReceivedQtyInput] = useState("");
  const [discrepancyReasonInput, setDiscrepancyReasonInput] = useState("");
  const [receiptBusy, setReceiptBusy] = useState(false);

  // CSV Export filters
  const [csvFrom, setCsvFrom] = useState("");
  const [csvTo, setCsvTo] = useState("");
  const [csvLot, setCsvLot] = useState("");
  const [csvProducer, setCsvProducer] = useState("");
  const [csvStatus, setCsvStatus] = useState("");

  const searchCode = useCallback(async (codeToSearch: string) => {
    const clean = codeToSearch.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/trace?code=${encodeURIComponent(clean)}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as AnyObj;
      if (!res.ok) {
        setError(String(json.error ?? "No encontrado."));
        return;
      }
      setResult(json);
    } catch {
      setError("Error de red al consultar trazabilidad.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode) {
      setQuery(initialCode);
      void searchCode(initialCode);
    }
  }, [initialCode, searchCode]);

  function handleCsvExport() {
    const params = new URLSearchParams();
    if (csvFrom) params.set("from", csvFrom);
    if (csvTo) params.set("to", csvTo);
    if (csvLot) params.set("lot", csvLot);
    if (csvProducer) params.set("producer", csvProducer);
    if (csvStatus) params.set("status", csvStatus);
    window.location.href = `/api/export/csv?${params.toString()}`;
  }

  const entityType = result ? String(result.entity_type) : null;
  const canRetain = canPerform(userRole, PERMISSIONS.releaseOrDiscardLot);
  const canConfirmReceipt = canPerform(userRole, PERMISSIONS.recordEvent);
  const showDemoHints = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

  async function handleToggleRetention(lotId: string, retain: boolean) {
    setActionMsg(null);
    setRetentionBusy(true);
    try {
      const res = await fetch(`/api/lots/${lotId}/retention`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retain,
          reason: retentionReason.trim(),
          occurred_at: new Date().toISOString(),
        }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionMsg({ kind: "err", text: j.error ?? "No se pudo actualizar la retención." });
        return;
      }
      setActionMsg({
        kind: "ok",
        text: retain
          ? "Guardado en el servidor: lote RETENIDO. Expedición bloqueada."
          : "Guardado en el servidor: retención levantada.",
      });
      setShowRetentionForm(false);
      setRetentionReason("");
      if (result?.code) await searchCode(String(result.code));
    } catch {
      setActionMsg({ kind: "err", text: "Sin conexión: retención requiere validación en línea." });
    } finally {
      setRetentionBusy(false);
    }
  }

  async function handleConfirmItemReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!receiptTargetItem) return;
    setActionMsg(null);
    setReceiptBusy(true);
    try {
      const recQty = Number(receivedQtyInput);
      const res = await fetch(`/api/deliveries/${receiptTargetItem.deliveryId}/receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          occurred_at: new Date().toISOString(),
          idempotency_key: `rec-${receiptTargetItem.deliveryItemId}-${Date.now()}`,
          items: [
            {
              delivery_item_id: receiptTargetItem.deliveryItemId,
              received_quantity: recQty,
              discrepancy_reason: discrepancyReasonInput.trim() || null,
            },
          ],
        }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionMsg({ kind: "err", text: j.error ?? "No se pudo registrar la recepción." });
        return;
      }
      setActionMsg({
        kind: "ok",
        text:
          recQty < receiptTargetItem.dispatchedQty
            ? `Guardado en el servidor: recepción parcial (${recQty}/${receiptTargetItem.dispatchedQty}) con divergencia registrada.`
            : "Guardado en el servidor: recepción completa confirmada.",
      });
      setReceiptTargetItem(null);
      setReceivedQtyInput("");
      setDiscrepancyReasonInput("");
      if (result?.code) await searchCode(String(result.code));
    } catch {
      setActionMsg({ kind: "err", text: "Sin conexión: la recepción se confirma en línea." });
    } finally {
      setReceiptBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <QrCode className="w-6 h-6 text-emerald-700" />
          Consulta por QR / Código y Línea de Tiempo Bidireccional
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Buscá por código o QR de planta madre, lote o entrega. Navegá desde el origen hasta las entregas y desde la entrega hasta cada lote, madre y genética.
        </p>
      </div>

      {/* Search Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void searchCode(query);
        }}
        className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap gap-2"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ej.: M-DEMO-001, L-DEMO-001, E-DEMO-001 o enlace QR"
            className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-5 py-2.5 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white font-semibold text-sm disabled:opacity-60"
        >
          {loading ? "Buscando..." : "Consultar ficha"}
        </button>
        {showDemoHints && (
          <div className="w-full flex flex-wrap gap-1.5 text-xs text-slate-600 pt-1">
            <span>Ejemplos demo:</span>
            {["M-DEMO-001", "L-DEMO-001", "E-DEMO-001", "M-DEMO-002"].map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setQuery(ex);
                  void searchCode(ex);
                }}
                className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-medium"
              >
                {ex}
              </button>
            ))}
          </div>
        )}
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}

      {/* Result Timeline */}
      {result && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-emerald-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-xs font-bold uppercase">
                {entityType === "mother_plant"
                  ? "Planta Madre"
                  : entityType === "lot"
                    ? "Lote de Plantines"
                    : "Entrega a Productor"}
              </span>
              <h2 className="text-xl font-extrabold text-slate-900">
                {String(result.code)} <span className="text-sm font-normal text-slate-500">(QR: {String(result.qr_code)})</span>
              </h2>
              <div className="flex flex-wrap gap-2 pt-1">
                {entityType === "mother_plant" && (() => {
                  const mp = result.mother_plant as AnyObj;
                  return (
                    <>
                      <Link
                        href={`/actividades?target_type=mother_plant&target_id=${encodeURIComponent(String(mp.id))}`}
                        className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold hover:bg-[#0e5132]"
                      >
                        Registrar actividad / medición
                      </Link>
                      <Link
                        href={`/lotes?mother_id=${encodeURIComponent(String(mp.id))}&sector_id=${encodeURIComponent(String(mp.sector_id ?? ""))}`}
                        className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold hover:bg-emerald-100"
                      >
                        Crear lote desde esta madre
                      </Link>
                    </>
                  );
                })()}
                {entityType === "lot" && (() => {
                  const lot = result.lot as AnyObj;
                  return (
                    <Link
                      href={`/actividades?target_type=lot&target_id=${encodeURIComponent(String(lot.lot_id))}`}
                      className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold hover:bg-[#0e5132]"
                    >
                      Registrar actividad en este lote
                    </Link>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir ficha / etiqueta
                </button>
              </div>
            </div>

            {/* Authenticated QR SVG */}
            <div className="print-card border border-slate-200 rounded-xl p-2 bg-white text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/qr?code=${encodeURIComponent(String(result.qr_code))}`}
                alt={`QR ${String(result.code)}`}
                className="w-28 h-28 mx-auto"
              />
              <div className="text-[11px] font-mono font-bold text-slate-800 mt-1">
                {String(result.code)}
              </div>
            </div>
          </div>

          {/* Mother Plant View (Forward trace: Mother -> Lots -> Deliveries) */}
          {entityType === "mother_plant" && (() => {
            const mp = result.mother_plant as AnyObj;
            const gen = mp.genetics as AnyObj | null;
            const sec = mp.sectors as AnyObj | null;
            const gh = (sec?.greenhouses as AnyObj) ?? null;
            const limitEval = result.limit_evaluation as { configured: boolean; displayText: string };
            const history = (result.history as AnyObj[]) ?? [];
            const lots = (result.lots as AnyObj[]) ?? [];
            const deliveryItems = (result.delivery_items as AnyObj[]) ?? [];
            const events = (result.events as AnyObj[]) ?? [];

            return (
              <div className="space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">Genética</div>
                    <div className="font-bold">{String(gen?.code ?? "")} — {String(gen?.name ?? "")}</div>
                    <div className="text-xs text-slate-600">
                      Origen documental: {String(gen?.documentary_origin ?? "No informado")}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Ubicación y Estado</div>
                    <div className="font-bold">
                      {String(gh?.name ?? "")} / {String(sec?.name ?? "")}
                    </div>
                    <div className="text-xs text-slate-600">
                      Estado: <strong>{String(mp.status)}</strong> · Alta: {formatAsuncionDateTime(String(mp.registered_at))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Límite referencial</div>
                    <div className="font-semibold">
                      {limitEval?.configured ? limitEval.displayText : "Sin límite configurado"}
                    </div>
                  </div>
                </div>

                {/* Lots generated from this mother */}
                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Lotes originados de esta planta madre ({lots.length})</h3>
                  {lots.length === 0 ? (
                    <p className="text-sm text-slate-500">Sin lotes registrados aún.</p>
                  ) : (
                    <div className="space-y-2">
                      {lots.map((l) => (
                        <div key={String(l.lot_id)} className="p-3 rounded-xl bg-slate-50 flex flex-wrap justify-between gap-2 text-sm">
                          <div>
                            <button
                              type="button"
                              onClick={() => void searchCode(String(l.lot_code))}
                              className="font-bold text-emerald-800 hover:underline"
                            >
                              {String(l.lot_code)}
                            </button>
                            <div className="text-xs text-slate-600">
                              Entrada real: <strong>{String(l.initial_quantity)}</strong> · Fecha: {formatAsuncionDateTime(String(l.occurred_at))}
                            </div>
                          </div>
                          <div className="text-xs flex flex-wrap gap-2 items-center">
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900">Eval: {String(l.en_evaluacion)}</span>
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">Lib: {String(l.liberada_disponible)}</span>
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900">Desc: {String(l.descartada)}</span>
                            <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900">Ent: {String(l.entregada)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Deliveries reached */}
                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Entregas alcanzadas ({deliveryItems.length})</h3>
                  {deliveryItems.length === 0 ? (
                    <p className="text-sm text-slate-500">Ningún lote de esta madre fue entregado aún.</p>
                  ) : (
                    <div className="space-y-2">
                      {deliveryItems.map((di) => {
                        const del = di.deliveries as AnyObj | null;
                        const prod = del?.producers as AnyObj | null;
                        const lotRef = di.seedling_lots as AnyObj | null;
                        return (
                          <div key={String(di.id)} className="p-3 rounded-xl bg-sky-50/70 border border-sky-100 flex flex-wrap justify-between gap-2 text-sm">
                            <div>
                              <button
                                type="button"
                                onClick={() => void searchCode(String(del?.code ?? ""))}
                                className="font-bold text-sky-900 hover:underline"
                              >
                                Entrega {String(del?.code ?? "")}
                              </button>{" "}
                              · Lote {String(lotRef?.code ?? "")} · <strong>{String(di.quantity)} plantines</strong>
                              <div className="text-xs text-slate-700">
                                Productor: {String(prod?.name ?? "")} · Comprobante: {String(del?.receipt_reference ?? "")}
                              </div>
                            </div>
                            <div className="text-xs text-slate-600">{formatAsuncionDateTime(String(del?.occurred_at ?? ""))}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* History & Events */}
                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Historial de sector/estado ({history.length}) y Eventos ({events.length})</h3>
                  <div className="space-y-2 text-xs sm:text-sm">
                    {history.map((h) => (
                      <div key={String(h.id)} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <strong>{String(h.change_type)}</strong>: {String(h.previous_status ?? "—")} → {String(h.new_status ?? "—")} · {String(h.reason ?? "")}
                        <div className="text-xs text-slate-500">
                          Evento: {formatAsuncionDateTime(String(h.occurred_at))} · Registro: {formatAsuncionDateTime(String(h.recorded_at))}
                        </div>
                      </div>
                    ))}
                    {events.map((ev) => (
                      <div key={String(ev.id)} className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-100">
                        <strong className="uppercase text-emerald-900">[{String(ev.category)}]</strong> {String(ev.event_type)}
                        {ev.measurement_value !== null && ev.measurement_value !== undefined && (
                          <span className="ml-2 font-bold">
                            {String(ev.measurement_value)} {String(ev.measurement_unit ?? "")}
                          </span>
                        )}
                        <div className="text-xs text-slate-600">{String(ev.notes ?? "")}</div>
                        <div className="text-xs text-slate-500">
                          Responsable: {String(ev.responsible_name ?? "—")} · Evento: {formatAsuncionDateTime(String(ev.occurred_at))} · Registro: {formatAsuncionDateTime(String(ev.recorded_at))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            );
          })()}

          {/* Lot View (Bidirectional: Backward to Mother/Genetics AND Forward to Deliveries) */}
          {entityType === "lot" && (() => {
            const lot = result.lot as AnyObj;
            const movements = (result.movements as AnyObj[]) ?? [];
            const deliveryItems = (result.delivery_items as AnyObj[]) ?? [];
            const retentionEvents = (result.retention_events as AnyObj[]) ?? [];
            const events = (result.events as AnyObj[]) ?? [];
            const isRetained = Boolean(lot.is_retained);

            return (
              <div className="space-y-4">
                {actionMsg && (
                  <div
                    className={`p-3 rounded-xl text-sm border font-medium ${
                      actionMsg.kind === "ok"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : "bg-red-50 border-red-200 text-red-800"
                    }`}
                  >
                    {actionMsg.text}
                  </div>
                )}

                {/* Control 1: Retention Status & Action right on the Lot Ficha */}
                <section
                  className={`rounded-2xl border p-4 space-y-2.5 ${
                    isRetained
                      ? "bg-rose-50 border-rose-300 text-rose-950"
                      : "bg-white border-slate-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm">
                      {isRetained ? (
                        <>
                          <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0" />
                          <div>
                            <span className="font-extrabold uppercase text-rose-900">
                              Lote RETENIDO — Expedición bloqueada
                            </span>
                            <div className="text-xs text-rose-800">
                              Motivo: <strong>{String(lot.retention_reason ?? "—")}</strong>
                              {lot.retained_at ? ` · Desde: ${formatAsuncionDateTime(String(lot.retained_at))}` : ""}
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="text-xs sm:text-sm text-slate-700">
                          Estado de retención: <strong className="text-emerald-800">Sin retención (habilitado para expedir saldo liberado)</strong>
                        </div>
                      )}
                    </div>
                    {canRetain && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowRetentionForm((v) => !v);
                          setRetentionReason("");
                        }}
                        className={`no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ${
                          isRetained
                            ? "bg-emerald-700 hover:bg-emerald-800 text-white"
                            : "bg-rose-700 hover:bg-rose-800 text-white"
                        }`}
                      >
                        {isRetained ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                        {isRetained ? "Levantar retención" : "Retener lote"}
                      </button>
                    )}
                  </div>

                  {showRetentionForm && canRetain && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleToggleRetention(String(lot.lot_id), !isRetained);
                      }}
                      className="pt-2 border-t border-slate-200 flex flex-wrap gap-2"
                    >
                      <input
                        required
                        minLength={3}
                        value={retentionReason}
                        onChange={(e) => setRetentionReason(e.target.value)}
                        placeholder={
                          isRetained
                            ? "Motivo para levantar la retención (obligatorio)"
                            : "Motivo para retener el lote y bloquear expedición (obligatorio)"
                        }
                        className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900"
                      />
                      <button
                        type="submit"
                        disabled={retentionBusy}
                        className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {retentionBusy ? "Guardando..." : "Confirmar"}
                      </button>
                    </form>
                  )}

                  {retentionEvents.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/70 text-xs space-y-1">
                      <div className="font-semibold text-slate-700">Historial inmutable de retenciones:</div>
                      {retentionEvents.map((re) => {
                        const actor = re.actor as AnyObj | null;
                        return (
                          <div key={String(re.id)} className="text-slate-600">
                            <strong className="uppercase">{String(re.action)}</strong> · {String(re.reason)} ·{" "}
                            {String(actor?.full_name ?? "—")} · {formatAsuncionDateTime(String(re.occurred_at))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">Origen (Planta Madre y Genética)</div>
                    <button
                      type="button"
                      onClick={() => void searchCode(String(lot.mother_plant_code))}
                      className="font-bold text-emerald-800 hover:underline block"
                    >
                      Madre: {String(lot.mother_plant_code)} →
                    </button>
                    <div className="text-xs text-slate-700">
                      Genética: <strong>{String(lot.genetic_code)}</strong> ({String(lot.genetic_name)})
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Saldos reconciliados (Entrada: {String(lot.initial_quantity)})</div>
                    <div className="text-xs flex flex-wrap gap-1.5 mt-1">
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">Eval: {String(lot.en_evaluacion)}</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">Lib: {String(lot.liberada_disponible)}</span>
                      <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900 font-semibold">Desc: {String(lot.descartada)}</span>
                      <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-semibold">Expedido: {String(lot.entregada)}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1.5 flex flex-wrap gap-2">
                      <span>Recibido: <strong>{String(lot.recibido_total ?? 0)}</strong></span>
                      <span>Pend. recepción: <strong>{String(lot.pendiente_recepcion_total ?? 0)}</strong></span>
                      <span>Divergencia: <strong className={Number(lot.divergencia_total ?? 0) > 0 ? "text-rose-700" : ""}>{String(lot.divergencia_total ?? 0)}</strong></span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Ubicación y Fechas</div>
                    <div className="font-semibold">
                      {String(lot.greenhouse_name)} / {String(lot.sector_name)}
                    </div>
                    <div className="text-xs text-slate-500">
                      Evento: {formatAsuncionDateTime(String(lot.occurred_at))}
                    </div>
                  </div>
                </div>

                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Movimientos inmutables del lote ({movements.length})</h3>
                  {movements.map((m) => {
                    const creator = m.creator as AnyObj | null;
                    return (
                      <div key={String(m.id)} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm">
                        <span className="font-bold uppercase">{String(m.movement_type)}</span> · Cant: <strong>{String(m.quantity)}</strong> · {String(m.reason ?? "")}
                        <div className="text-xs text-slate-500">
                          Autor: {String(creator?.full_name ?? "—")} · Evento: {formatAsuncionDateTime(String(m.occurred_at))} · Registro: {formatAsuncionDateTime(String(m.recorded_at))}
                        </div>
                      </div>
                    );
                  })}
                </section>

                {/* Control 2: Dispatched vs Received (Partial Receipt & Discrepancy Reason) */}
                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                  <h3 className="font-bold text-slate-900">
                    Entregas de este lote — Expedido vs. Recibido ({deliveryItems.length})
                  </h3>
                  {deliveryItems.length === 0 ? (
                    <p className="text-sm text-slate-500">Este lote aún no tiene entregas.</p>
                  ) : (
                    deliveryItems.map((di) => {
                      const del = di.deliveries as AnyObj | null;
                      const prod = del?.producers as AnyObj | null;
                      const dispatchedQty = Number(di.quantity ?? 0);
                      const hasReceipt = di.received_quantity !== null && di.received_quantity !== undefined;
                      const receivedQty = hasReceipt ? Number(di.received_quantity) : null;
                      const discrepancyQty = hasReceipt ? Number(di.discrepancy_quantity ?? 0) : null;
                      const isEditingThis = receiptTargetItem?.deliveryItemId === String(di.id);

                      return (
                        <div key={String(di.id)} className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-2 text-sm">
                          <div className="flex flex-wrap justify-between gap-2">
                            <div>
                              <button
                                type="button"
                                onClick={() => void searchCode(String(del?.code ?? ""))}
                                className="font-bold text-sky-900 hover:underline"
                              >
                                {String(del?.code ?? "")} →
                              </button>{" "}
                              · Expedido: <strong>{dispatchedQty}</strong> · Productor: {String(prod?.name ?? "")}
                              <div className="text-xs text-slate-600">Comprobante: {String(del?.receipt_reference ?? "")}</div>
                            </div>
                            <div className="text-right text-xs">
                              <div className="text-slate-600">{formatAsuncionDateTime(String(del?.occurred_at ?? ""))}</div>
                              {hasReceipt ? (
                                <span
                                  className={`inline-block mt-1 px-2 py-0.5 rounded-full font-bold ${
                                    discrepancyQty && discrepancyQty > 0
                                      ? "bg-amber-200 text-amber-950"
                                      : "bg-emerald-100 text-emerald-900"
                                  }`}
                                >
                                  Recibido: {receivedQty} / {dispatchedQty}
                                  {discrepancyQty && discrepancyQty > 0 ? ` (Divergencia: ${discrepancyQty})` : " (Completa)"}
                                </span>
                              ) : (
                                <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 font-bold">
                                  Pendiente de recepción
                                </span>
                              )}
                            </div>
                          </div>

                          {hasReceipt && Boolean(di.discrepancy_reason) && (
                            <div className="text-xs p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950">
                              <strong>Motivo de divergencia:</strong> {String(di.discrepancy_reason)}
                            </div>
                          )}

                          {!hasReceipt && canConfirmReceipt && del && (
                            <div className="no-print">
                              {!isEditingThis ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReceiptTargetItem({
                                      deliveryId: String(del.id),
                                      deliveryItemId: String(di.id),
                                      dispatchedQty,
                                    });
                                    setReceivedQtyInput(String(dispatchedQty));
                                    setDiscrepancyReasonInput("");
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-[#146c43] hover:bg-[#0e5132] text-white text-xs font-semibold"
                                >
                                  Confirmar recepción (total o parcial)
                                </button>
                              ) : (
                                <form onSubmit={handleConfirmItemReceipt} className="p-3 rounded-xl bg-white border border-emerald-200 space-y-2">
                                  <div className="text-xs font-bold text-slate-800">
                                    Confirmar recepción de {String(del.code)} (Expedido: {dispatchedQty})
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={dispatchedQty}
                                      required
                                      value={receivedQtyInput}
                                      onChange={(e) => setReceivedQtyInput(e.target.value)}
                                      placeholder="Cantidad efectivamente recibida"
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                                    />
                                    <input
                                      required={Number(receivedQtyInput) < dispatchedQty}
                                      value={discrepancyReasonInput}
                                      onChange={(e) => setDiscrepancyReasonInput(e.target.value)}
                                      placeholder={
                                        Number(receivedQtyInput) < dispatchedQty
                                          ? "Motivo de divergencia (obligatorio)"
                                          : "Observación (opcional)"
                                      }
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                                    />
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      type="submit"
                                      disabled={receiptBusy}
                                      className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                      {receiptBusy ? "Guardando..." : "Guardar recepción"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setReceiptTargetItem(null)}
                                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                </form>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Eventos y mediciones del lote ({events.length})</h3>
                  {events.length === 0 ? (
                    <p className="text-sm text-slate-500">Sin eventos directos registrados para este lote.</p>
                  ) : (
                    events.map((ev) => (
                      <div key={String(ev.id)} className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-100 text-xs sm:text-sm">
                        <strong className="uppercase">[{String(ev.category)}]</strong> {String(ev.event_type)}
                        {ev.measurement_value !== null && ev.measurement_value !== undefined && (
                          <span className="ml-2 font-bold">
                            {String(ev.measurement_value)} {String(ev.measurement_unit ?? "")}
                          </span>
                        )}
                        <div className="text-xs text-slate-600">{String(ev.notes ?? "")}</div>
                        <div className="text-xs text-slate-500">
                          Evento: {formatAsuncionDateTime(String(ev.occurred_at))} · Registro: {formatAsuncionDateTime(String(ev.recorded_at))}
                        </div>
                      </div>
                    ))
                  )}
                </section>
              </div>
            );
          })()}

          {/* Delivery View (Backward trace: Delivery -> Every Lot -> Mother Plant -> Genetics) */}
          {entityType === "delivery" && (() => {
            const del = result.delivery as AnyObj;
            const prod = del.producers as AnyObj | null;
            const resp = del.responsible as AnyObj | null;
            const items = (result.items as AnyObj[]) ?? [];
            const events = (result.events as AnyObj[]) ?? [];

            return (
              <div className="space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">Productor destinatario</div>
                    <div className="font-bold">{String(prod?.name ?? "")} ({String(prod?.code ?? "")})</div>
                    <div className="text-xs text-slate-600">{String(prod?.community_or_zone ?? "")}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Comprobante y Responsable</div>
                    <div className="font-bold">Comprobante: {String(del.receipt_reference)}</div>
                    <div className="text-xs text-slate-600">Responsable: {String(resp?.full_name ?? "—")}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Fecha/Hora y Estado</div>
                    <div className="font-semibold">{formatAsuncionDateTime(String(del.occurred_at))}</div>
                    <div className="text-xs text-slate-600">Estado: <strong>{String(del.status)}</strong></div>
                  </div>
                </div>

                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                  <h3 className="font-bold text-slate-900">
                    Origen completo por lote incluido en esta entrega ({items.length})
                  </h3>
                  {items.map((it) => {
                    const lot = it.seedling_lots as AnyObj | null;
                    const mp = lot?.mother_plants as AnyObj | null;
                    const gen = mp?.genetics as AnyObj | null;
                    return (
                      <div key={String(it.id)} className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1 text-sm">
                        <div className="flex flex-wrap justify-between gap-2">
                          <div className="font-bold">
                            Lote{" "}
                            <button
                              type="button"
                              onClick={() => void searchCode(String(lot?.code ?? ""))}
                              className="text-emerald-800 underline"
                            >
                              {String(lot?.code ?? "")}
                            </button>
                            {" "}→ Planta Madre{" "}
                            <button
                              type="button"
                              onClick={() => void searchCode(String(mp?.code ?? ""))}
                              className="text-emerald-800 underline"
                            >
                              {String(mp?.code ?? "")}
                            </button>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-900 font-bold text-xs">
                            {String(it.quantity)} plantines entregados
                          </span>
                        </div>
                        <div className="text-xs text-slate-700">
                          Genética: <strong>{String(gen?.code ?? "")} — {String(gen?.name ?? "")}</strong>
                          {gen?.documentary_origin ? ` · Origen doc.: ${String(gen.documentary_origin)}` : ""}
                        </div>
                      </div>
                    );
                  })}
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900">Eventos trazados en la cadena ({events.length})</h3>
                  {events.length === 0 ? (
                    <p className="text-sm text-slate-500">Sin eventos adicionales registrados.</p>
                  ) : (
                    events.map((ev) => (
                      <div key={String(ev.id)} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm">
                        <strong className="uppercase">[{String(ev.category)}]</strong> {String(ev.event_type)}
                        {ev.measurement_value !== null && ev.measurement_value !== undefined && (
                          <span className="ml-2 font-bold">
                            {String(ev.measurement_value)} {String(ev.measurement_unit ?? "")}
                          </span>
                        )}
                        <div className="text-xs text-slate-500">
                          Objetivo: {String(ev.target_type)} · Evento: {formatAsuncionDateTime(String(ev.occurred_at))}
                        </div>
                      </div>
                    ))
                  )}
                </section>
              </div>
            );
          })()}
        </div>
      )}

      {/* CSV Filtered Export Card */}
      <section className="no-print bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <Download className="w-5 h-5 text-emerald-700" />
              Exportar extracto CSV de trazabilidad
            </h2>
            <p className="text-xs text-slate-600">
              Filtrá por período, lote, productor o estado. Horarios en America/Asuncion.
            </p>
          </div>
          <Link href="/etiquetas" className="text-xs font-semibold text-emerald-700 hover:underline">
            Ir a impresión masiva de etiquetas QR →
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            type="date"
            value={csvFrom}
            onChange={(e) => setCsvFrom(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
            aria-label="Desde"
          />
          <input
            type="date"
            value={csvTo}
            onChange={(e) => setCsvTo(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
            aria-label="Hasta"
          />
          <input
            type="text"
            value={csvLot}
            onChange={(e) => setCsvLot(e.target.value)}
            placeholder="Código de lote"
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
          />
          <input
            type="text"
            value={csvProducer}
            onChange={(e) => setCsvProducer(e.target.value)}
            placeholder="Productor o código"
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
          />
          <select
            value={csvStatus}
            onChange={(e) => setCsvStatus(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
          >
            <option value="">Todos los estados</option>
            <option value="en_evaluacion">En evaluación</option>
            <option value="liberada_disponible">Liberada disponible</option>
            <option value="descartada">Descartada</option>
            <option value="entregada">Entregada</option>
            <option value="estorno">Estornos</option>
          </select>
        </div>

        <button
          type="button"
          onClick={handleCsvExport}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
        >
          <Download className="w-4 h-4" />
          Descargar CSV
        </button>
      </section>
    </div>
  );
}
