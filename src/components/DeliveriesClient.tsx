"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Truck } from "lucide-react";
import { asuncionInputToUtcIso, formatAsuncionDateTime, utcToAsuncionInputValue } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { useOfflineDrafts } from "./OfflineDraftProvider";

type AnyObj = Record<string, unknown>;

interface DraftLine {
  lot_id: string;
  quantity: string;
}

export function DeliveriesClient({ userRole }: { userRole: UserRole }) {
  const [deliveries, setDeliveries] = useState<AnyObj[]>([]);
  const [producers, setProducers] = useState<AnyObj[]>([]);
  const [availableLots, setAvailableLots] = useState<AnyObj[]>([]);
  const [banner, setBanner] = useState<{ kind: "server" | "pending" | "err"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { isOnline, submitMutation } = useOfflineDrafts();

  // Multi-lot delivery form with stable idempotency key per draft session
  const [code, setCode] = useState("");
  const [producerId, setProducerId] = useState("");
  const [receiptRef, setReceiptRef] = useState("");
  const [occurredAt, setOccurredAt] = useState(() => utcToAsuncionInputValue());
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ lot_id: "", quantity: "" }]);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `del-${Date.now()}`
  );

  // Reception confirmation state
  const [receiptTarget, setReceiptTarget] = useState<{
    deliveryId: string;
    deliveryItemId: string;
    dispatchedQty: number;
    lotCode: string;
  } | null>(null);
  const [receivedQty, setReceivedQty] = useState("");
  const [discrepancyReason, setDiscrepancyReason] = useState("");
  const [receiptBusy, setReceiptBusy] = useState(false);

  const load = useCallback(async () => {
    const [dRes, cRes, lRes] = await Promise.all([
      fetch("/api/deliveries", { cache: "no-store" }),
      fetch("/api/catalogs", { cache: "no-store" }),
      fetch("/api/lots?state=liberada_disponible", { cache: "no-store" }),
    ]);
    if (dRes.ok) setDeliveries(((await dRes.json()) as { deliveries: AnyObj[] }).deliveries ?? []);
    if (cRes.ok) setProducers(((await cRes.json()) as { producers: AnyObj[] }).producers ?? []);
    if (lRes.ok) setAvailableLots(((await lRes.json()) as { lots: AnyObj[] }).lots ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function addLine() {
    setLines((prev) => [...prev, { lot_id: "", quantity: "" }]);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateLine(idx: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setBanner(null);

    try {
      const items = lines
        .filter((l) => l.lot_id && Number(l.quantity) > 0)
        .map((l) => ({ lot_id: l.lot_id, quantity: Number(l.quantity) }));

      if (items.length === 0) {
        setBanner({ kind: "err", text: "Agregá al menos un lote con cantidad mayor a cero." });
        return;
      }

      const result = await submitMutation({
        kind: "delivery",
        endpoint: "/api/deliveries",
        idempotencyKey,
        payload: {
          code: code.trim(),
          producer_id: producerId,
          receipt_reference: receiptRef.trim(),
          occurred_at: asuncionInputToUtcIso(occurredAt),
          notes: notes.trim() || null,
          items,
        },
        summary: `Entrega ${code.trim()} (${items.length} lote/s, comp. ${receiptRef.trim()})`,
      });

      if (result.status === "guardado_servidor") {
        setBanner({
          kind: "server",
          text: "Guardado en el servidor: entrega confirmada y saldos descontados atómicamente.",
        });
        setCode("");
        setReceiptRef("");
        setNotes("");
        setLines([{ lot_id: "", quantity: "" }]);
        // Rotate idempotency key for the next new delivery
        setIdempotencyKey(
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `del-${Date.now()}`
        );
        await load();
      } else if (result.status === "pendiente_sincronizar") {
        setBanner({
          kind: "pending",
          text: "Pendiente de sincronizar: sin conexión. Las entregas solo se confirman en línea en el servidor (borrador conservado).",
        });
      } else {
        setBanner({ kind: "err", text: result.error ?? "Entrega rechazada por el servidor." });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!receiptTarget) return;
    setReceiptBusy(true);
    setBanner(null);
    try {
      const qty = Number(receivedQty);
      const res = await fetch(`/api/deliveries/${receiptTarget.deliveryId}/receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          occurred_at: new Date().toISOString(),
          idempotency_key: `rec-del-${receiptTarget.deliveryItemId}-${Date.now()}`,
          items: [
            {
              delivery_item_id: receiptTarget.deliveryItemId,
              received_quantity: qty,
              discrepancy_reason: discrepancyReason.trim() || null,
            },
          ],
        }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBanner({ kind: "err", text: j.error ?? "No se pudo confirmar la recepción." });
        return;
      }
      setBanner({
        kind: "server",
        text:
          qty < receiptTarget.dispatchedQty
            ? `Guardado en el servidor: recepción parcial confirmada (${qty}/${receiptTarget.dispatchedQty}) con motivo de divergencia.`
            : `Guardado en el servidor: recepción completa confirmada (${qty}/${receiptTarget.dispatchedQty}).`,
      });
      setReceiptTarget(null);
      setReceivedQty("");
      setDiscrepancyReason("");
      await load();
    } catch {
      setBanner({ kind: "err", text: "Sin conexión: la recepción requiere validación en línea." });
    } finally {
      setReceiptBusy(false);
    }
  }

  const canDeliver = canPerform(userRole, PERMISSIONS.confirmDelivery);
  const canConfirmReceipt = canPerform(userRole, PERMISSIONS.recordEvent);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Truck className="w-6 h-6 text-sky-700" />
          Expedición y Entregas a Productores
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Entregas parciales o totales con varios lotes en la misma operación, preservando la cantidad exacta de cada lote. Clave de idempotencia activa contra doble clic.
        </p>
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

      {canDeliver && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-900 text-sm sm:text-base">
              Nueva entrega a productor registrado
            </h2>
            {!isOnline && (
              <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                Requiere validación en línea
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Código entrega (ej. E-DEMO-002)"
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <select
              required
              value={producerId}
              onChange={(e) => setProducerId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="">Seleccionar productor...</option>
              {producers.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </select>
            <input
              required
              value={receiptRef}
              onChange={(e) => setReceiptRef(e.target.value)}
              placeholder="Referencia comprobante / remisión"
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="datetime-local"
              required
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          {/* Multi-lot lines */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase">
                Lotes incluidos en esta entrega (solo saldo liberado disponible)
              </label>
              <button
                type="button"
                onClick={addLine}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 text-xs font-semibold hover:bg-emerald-100"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar otro lote
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="flex flex-wrap gap-2 items-center">
                <select
                  required
                  value={line.lot_id}
                  onChange={(e) => updateLine(idx, { lot_id: e.target.value })}
                  className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="">Seleccionar lote liberado...</option>
                  {availableLots.map((l) => {
                    const retained = Boolean(l.is_retained);
                    return (
                      <option key={String(l.lot_id)} value={String(l.lot_id)} disabled={retained}>
                        {String(l.lot_code)} — Madre {String(l.mother_plant_code)} ({String(l.genetic_code)}) · Disp.:{" "}
                        {String(l.liberada_disponible)}
                        {retained ? " [RETENIDO — NO EXPEDIBLE]" : ""}
                      </option>
                    );
                  })}
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  value={line.quantity}
                  onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                  placeholder="Cantidad"
                  className="w-32 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                {lines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeLine(idx)}
                    className="p-2 rounded-lg text-rose-700 hover:bg-rose-50"
                    aria-label="Quitar lote"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Observaciones de entrega (opcional)"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />

          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white text-sm font-semibold disabled:opacity-60"
          >
            {submitting ? "Validando en el servidor..." : "Confirmar entrega en línea"}
          </button>
        </form>
      )}

      {/* Deliveries list */}
      <section className="space-y-3">
        {deliveries.map((d) => {
          const prod = d.producers as AnyObj | null;
          const resp = d.responsible as AnyObj | null;
          const items = (d.delivery_items as AnyObj[]) ?? [];
          return (
            <div key={String(d.id)} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link
                    href={`/q/${encodeURIComponent(String(d.code))}`}
                    className="text-base font-extrabold text-emerald-800 hover:underline"
                  >
                    {String(d.code)}
                  </Link>{" "}
                  · Comprobante: <strong>{String(d.receipt_reference)}</strong>
                  <div className="text-xs sm:text-sm text-slate-700">
                    Productor: <strong>{String(prod?.name ?? "—")}</strong> ({String(prod?.code ?? "")}) · Responsable:{" "}
                    {String(resp?.full_name ?? "—")}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-600 space-y-1">
                  <div className="font-semibold">{formatAsuncionDateTime(String(d.occurred_at))}</div>
                  <div className="flex flex-wrap justify-end gap-1">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 font-bold">
                      {String(d.status)}
                    </span>
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full font-bold ${
                        d.receipt_status === "recibida_completa"
                          ? "bg-emerald-100 text-emerald-900"
                          : d.receipt_status === "recibida_parcial"
                            ? "bg-amber-200 text-amber-950"
                            : "bg-slate-200 text-slate-800"
                      }`}
                    >
                      {d.receipt_status === "recibida_completa"
                        ? "Recibida completa"
                        : d.receipt_status === "recibida_parcial"
                          ? "Recibida parcial (divergencia)"
                          : "Pendiente de recepción"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-1 space-y-1.5">
                {items.map((it) => {
                  const lot = it.seedling_lots as AnyObj | null;
                  const mp = lot?.mother_plants as AnyObj | null;
                  const gen = mp?.genetics as AnyObj | null;
                  const dispatchedQty = Number(it.quantity ?? 0);
                  const hasReceipt = it.received_quantity !== null && it.received_quantity !== undefined;
                  const recQty = hasReceipt ? Number(it.received_quantity) : null;
                  const discQty = hasReceipt ? Number(it.discrepancy_quantity ?? 0) : null;
                  const isEditing = receiptTarget?.deliveryItemId === String(it.id);

                  return (
                    <div
                      key={String(it.id)}
                      className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-1.5"
                    >
                      <div className="flex flex-wrap justify-between gap-2 items-center">
                        <span>
                          Lote{" "}
                          <Link
                            href={`/q/${encodeURIComponent(String(lot?.code ?? ""))}`}
                            className="font-bold text-emerald-800 hover:underline"
                          >
                            {String(lot?.code ?? "")}
                          </Link>{" "}
                          ← Madre <strong>{String(mp?.code ?? "")}</strong> ← Genética{" "}
                          <strong>{String(gen?.code ?? "")}</strong> ({String(gen?.name ?? "")})
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sky-900">Expedido: {dispatchedQty}</span>
                          {hasReceipt ? (
                            <span
                              className={`px-2 py-0.5 rounded font-bold ${
                                discQty && discQty > 0
                                  ? "bg-amber-100 text-amber-950"
                                  : "bg-emerald-100 text-emerald-900"
                              }`}
                            >
                              Recibido: {recQty}
                              {discQty && discQty > 0 ? ` (Div.: ${discQty})` : ""}
                            </span>
                          ) : (
                            canConfirmReceipt && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReceiptTarget({
                                    deliveryId: String(d.id),
                                    deliveryItemId: String(it.id),
                                    dispatchedQty,
                                    lotCode: String(lot?.code ?? ""),
                                  });
                                  setReceivedQty(String(dispatchedQty));
                                  setDiscrepancyReason("");
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#146c43] text-white font-semibold hover:bg-[#0e5132]"
                              >
                                Confirmar recepción
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {hasReceipt && Boolean(it.discrepancy_reason) && (
                        <div className="text-amber-950 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                          <strong>Motivo de divergencia:</strong> {String(it.discrepancy_reason)}
                        </div>
                      )}

                      {isEditing && (
                        <form onSubmit={handleConfirmReceipt} className="p-2.5 rounded-lg bg-white border border-emerald-200 space-y-2">
                          <div className="font-bold text-slate-800">
                            Recepción lote {receiptTarget.lotCode} (Expedido: {dispatchedQty})
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <input
                              type="number"
                              min={0}
                              max={dispatchedQty}
                              required
                              value={receivedQty}
                              onChange={(e) => setReceivedQty(e.target.value)}
                              placeholder="Cantidad recibida"
                              className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300"
                            />
                            <input
                              required={Number(receivedQty) < dispatchedQty}
                              value={discrepancyReason}
                              onChange={(e) => setDiscrepancyReason(e.target.value)}
                              placeholder={
                                Number(receivedQty) < dispatchedQty
                                  ? "Motivo de divergencia (obligatorio)"
                                  : "Observación (opcional)"
                              }
                              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-300"
                            />
                            <button
                              type="submit"
                              disabled={receiptBusy}
                              className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white font-semibold"
                            >
                              {receiptBusy ? "Guardando..." : "Confirmar"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setReceiptTarget(null)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300"
                            >
                              Cancelar
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>

              <Link
                href={`/q/${encodeURIComponent(String(d.code))}`}
                className="inline-block text-xs font-semibold text-emerald-700 hover:underline"
              >
                Abrir trazabilidad completa hasta genética y planta madre →
              </Link>
            </div>
          );
        })}
      </section>
    </div>
  );
}
