"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Boxes, Lock, Plus, RotateCcw, ShieldCheck, Unlock } from "lucide-react";
import { asuncionInputToUtcIso, formatAsuncionDateTime, utcToAsuncionInputValue } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { useOfflineDrafts } from "./OfflineDraftProvider";

type AnyObj = Record<string, unknown>;

export function LotsClient({ userRole }: { userRole: UserRole }) {
  const [lots, setLots] = useState<AnyObj[]>([]);
  const [movements, setMovements] = useState<AnyObj[]>([]);
  const [mothers, setMothers] = useState<AnyObj[]>([]);
  const [sectors, setSectors] = useState<AnyObj[]>([]);
  const [filterMother, setFilterMother] = useState("");
  const [filterState, setFilterState] = useState("");
  const [banner, setBanner] = useState<{ kind: "server" | "pending" | "err"; text: string } | null>(null);

  const { isOnline, submitMutation } = useOfflineDrafts();

  // Create lot form (1 mother per lot; genetics comes strictly from mother!)
  const [code, setCode] = useState("");
  const [motherId, setMotherId] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("mother_id") ?? "";
  });
  const [sectorId, setSectorId] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("sector_id") ?? "";
  });
  const [initialQty, setInitialQty] = useState("");
  const [occurredAt, setOccurredAt] = useState(() => utcToAsuncionInputValue());
  const [notes, setNotes] = useState("");

  // Quality movement modal/inline form
  const [activeLotId, setActiveLotId] = useState<string | null>(null);
  const [movType, setMovType] = useState<"liberacion" | "descarte_evaluacion" | "descarte_liberado" | "ajuste">("liberacion");
  const [movQty, setMovQty] = useState("");
  const [movReason, setMovReason] = useState("");

  // Reversal form
  const [reverseMovId, setReverseMovId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  // Retention form
  const [retentionLotId, setRetentionLotId] = useState<string | null>(null);
  const [retentionReason, setRetentionReason] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (filterMother) params.set("mother_plant_id", filterMother);
    if (filterState) params.set("state", filterState);

    const [lRes, mRes, cRes] = await Promise.all([
      fetch(`/api/lots?${params.toString()}`, { cache: "no-store" }),
      fetch("/api/mothers", { cache: "no-store" }),
      fetch("/api/catalogs", { cache: "no-store" }),
    ]);

    if (lRes.ok) {
      const lj = (await lRes.json()) as { lots: AnyObj[]; recent_movements: AnyObj[] };
      setLots(lj.lots ?? []);
      setMovements(lj.recent_movements ?? []);
    }
    if (mRes.ok) {
      setMothers(((await mRes.json()) as { mother_plants: AnyObj[] }).mother_plants ?? []);
    }
    if (cRes.ok) {
      setSectors(((await cRes.json()) as { sectors: AnyObj[] }).sectors ?? []);
    }
  }, [filterMother, filterState]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedMother = mothers.find((m) => String(m.id) === motherId);
  const inheritedGenetic = selectedMother?.genetics as AnyObj | undefined;

  async function handleCreateLot(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);

    const result = await submitMutation({
      kind: "create_lot",
      endpoint: "/api/lots",
      payload: {
        code: code.trim(),
        mother_plant_id: motherId,
        sector_id: sectorId,
        initial_quantity: Number(initialQty),
        occurred_at: asuncionInputToUtcIso(occurredAt),
        notes: notes.trim() || null,
      },
      summary: `Crear lote ${code.trim()} (${initialQty} plantines)`,
    });

    if (result.status === "guardado_servidor") {
      setBanner({ kind: "server", text: "Guardado en el servidor: lote creado con entrada inicial en evaluación." });
      setCode("");
      setInitialQty("");
      setNotes("");
      await load();
    } else if (result.status === "pendiente_sincronizar") {
      setBanner({ kind: "pending", text: "Pendiente de sincronizar: borrador de lote guardado localmente." });
    } else {
      setBanner({ kind: "err", text: result.error ?? "No se pudo crear el lote." });
    }
  }

  async function handleQualityMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!activeLotId) return;
    setBanner(null);

    const result = await submitMutation({
      kind: "quality_movement",
      endpoint: `/api/lots/${activeLotId}/movements`,
      payload: {
        movement_type: movType,
        quantity: Number(movQty),
        reason: movReason.trim() || null,
        occurred_at: new Date().toISOString(),
      },
      summary: `Calidad (${movType}) ${movQty} plantines`,
    });

    if (result.status === "guardado_servidor") {
      setBanner({ kind: "server", text: "Guardado en el servidor: movimiento de calidad validado y saldos actualizados." });
      setActiveLotId(null);
      setMovQty("");
      setMovReason("");
      await load();
    } else if (result.status === "pendiente_sincronizar") {
      setBanner({
        kind: "pending",
        text: "Pendiente de sincronizar: sin conexión. Liberación/descarte solo se confirman en línea en el servidor (borrador conservado).",
      });
    } else {
      setBanner({ kind: "err", text: result.error ?? "Movimiento rechazado." });
    }
  }

  async function handleReverse(e: React.FormEvent) {
    e.preventDefault();
    if (!reverseMovId) return;
    setBanner(null);

    const result = await submitMutation({
      kind: "reversal",
      endpoint: `/api/movements/${reverseMovId}/reverse`,
      payload: {
        reason: reverseReason.trim(),
        occurred_at: new Date().toISOString(),
      },
      summary: `Estorno de movimiento (${reverseReason.trim()})`,
    });

    if (result.status === "guardado_servidor") {
      setBanner({ kind: "server", text: "Guardado en el servidor: estorno explícito registrado preservando el movimiento original." });
      setReverseMovId(null);
      setReverseReason("");
      await load();
    } else if (result.status === "pendiente_sincronizar") {
      setBanner({
        kind: "pending",
        text: "Pendiente de sincronizar: el estorno solo se confirma en línea en el servidor (borrador conservado).",
      });
    } else {
      setBanner({ kind: "err", text: result.error ?? "No se pudo estornar." });
    }
  }

  async function handleToggleRetention(e: React.FormEvent, lotId: string, nextRetain: boolean) {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch(`/api/lots/${lotId}/retention`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retain: nextRetain,
          reason: retentionReason.trim(),
          occurred_at: new Date().toISOString(),
        }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBanner({ kind: "err", text: j.error ?? "No se pudo cambiar el estado de retención." });
        return;
      }
      setBanner({
        kind: "server",
        text: nextRetain
          ? "Guardado en el servidor: lote RETENIDO (expedición bloqueada)."
          : "Guardado en el servidor: retención levantada.",
      });
      setRetentionLotId(null);
      setRetentionReason("");
      await load();
    } catch {
      setBanner({ kind: "err", text: "Sin conexión: la retención requiere validación en línea." });
    }
  }

  const canCreateLot = canPerform(userRole, PERMISSIONS.createLot);
  const canQuality = canPerform(userRole, PERMISSIONS.releaseOrDiscardLot);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Boxes className="w-6 h-6 text-emerald-700" />
          Lotes de Plantines y Control de Calidad
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Una planta madre por lote (la genética se hereda automáticamente). Saldos movidos únicamente por eventos inmutables.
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

      {/* Create Lot Form */}
      {canCreateLot && (
        <form
          onSubmit={handleCreateLot}
          className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3"
        >
          <h2 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-emerald-700" />
            Crear lote de plantines (1 planta madre por lote)
          </h2>
          <p className="text-xs text-slate-600">
            Si varias plantas madre participan en la misma fecha, generá un lote separado por cada madre.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Código del lote (ej. L-DEMO-003)"
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <select
              required
              value={motherId}
              onChange={(e) => setMotherId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="">Seleccionar planta madre...</option>
              {mothers.map((m) => {
                const g = m.genetics as AnyObj | null;
                return (
                  <option key={String(m.id)} value={String(m.id)}>
                    {String(m.code)} — {String(g?.code ?? "")} ({String(g?.name ?? "")})
                  </option>
                );
              })}
            </select>
            <div className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/70 text-xs sm:text-sm text-emerald-950 flex items-center">
              <span>
                <strong>Genética (heredada):</strong>{" "}
                {inheritedGenetic
                  ? `${String(inheritedGenetic.code)} — ${String(inheritedGenetic.name)}`
                  : "Seleccioná una planta madre"}
              </span>
            </div>
            <select
              required
              value={sectorId}
              onChange={(e) => setSectorId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="">Sector inicial del lote...</option>
              {sectors.map((s) => (
                <option key={String(s.id)} value={String(s.id)}>
                  {String(s.code)} — {String(s.name)}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              required
              value={initialQty}
              onChange={(e) => setInitialQty(e.target.value)}
              placeholder="Cantidad real de entrada"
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
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Observación (opcional)"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white text-sm font-semibold"
          >
            Registrar lote
          </button>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2 items-center">
        <select
          value={filterMother}
          onChange={(e) => setFilterMother(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
        >
          <option value="">Todas las plantas madre</option>
          {mothers.map((m) => (
            <option key={String(m.id)} value={String(m.id)}>
              {String(m.code)}
            </option>
          ))}
        </select>
        <select
          value={filterState}
          onChange={(e) => setFilterState(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
        >
          <option value="">Todos los estados de saldo</option>
          <option value="en_evaluacion">Con saldo en evaluación</option>
          <option value="liberada_disponible">Con saldo liberado disponible</option>
          <option value="descartada">Con descartes</option>
          <option value="entregada">Con entregas</option>
        </select>
      </div>

      {/* Lots Grid */}
      <section className="space-y-3">
        {lots.map((l) => {
          const limitEval = l.limit_evaluation as { configured: boolean; displayText: string };
          const isRetained = Boolean(l.is_retained);
          return (
            <div
              key={String(l.lot_id)}
              className={`bg-white rounded-2xl border p-4 shadow-sm space-y-3 ${
                isRetained ? "border-rose-300 bg-rose-50/20" : "border-slate-200"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/q/${encodeURIComponent(String(l.lot_code))}`}
                      className="text-base font-extrabold text-emerald-800 hover:underline"
                    >
                      {String(l.lot_code)}
                    </Link>
                    <span className="text-xs text-slate-500">(QR: {String(l.lot_qr_code)})</span>
                    {isRetained && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 border border-rose-300 text-rose-900 text-[11px] font-extrabold uppercase">
                        RETENIDO — No expedible
                      </span>
                    )}
                  </div>
                  {isRetained && Boolean(l.retention_reason) && (
                    <div className="text-xs text-rose-800 mt-0.5">
                      Motivo de retención: <strong>{String(l.retention_reason)}</strong>
                    </div>
                  )}
                  <div className="text-xs sm:text-sm text-slate-700">
                    Madre: <strong>{String(l.mother_plant_code)}</strong> · Genética:{" "}
                    <strong>{String(l.genetic_code)}</strong> ({String(l.genetic_name)}) · Sector: {String(l.sector_code)}
                  </div>
                  <div className="text-xs text-slate-500">
                    Entrada: <strong>{String(l.initial_quantity)}</strong> plantines · Fecha:{" "}
                    {formatAsuncionDateTime(String(l.occurred_at))} · Límite ref.:{" "}
                    {limitEval?.configured ? limitEval.displayText : "Sin límite configurado"}
                  </div>
                </div>

                {canQuality && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveLotId(String(l.lot_id));
                        setRetentionLotId(null);
                        setMovType("liberacion");
                        setMovQty("");
                        setMovReason("");
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      Evaluar / Liberar / Descartar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRetentionLotId(String(l.lot_id));
                        setActiveLotId(null);
                        setRetentionReason("");
                      }}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold ${
                        isRetained
                          ? "bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100"
                          : "bg-rose-50 border border-rose-300 text-rose-900 hover:bg-rose-100"
                      }`}
                    >
                      {isRetained ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                      {isRetained ? "Levantar retención" : "Retener"}
                    </button>
                  </div>
                )}
              </div>

              {/* 4 Quantitative Buckets */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div className="p-2 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-amber-800 font-medium">En evaluación</div>
                  <div className="text-lg font-extrabold text-amber-950">{String(l.en_evaluacion)}</div>
                </div>
                <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-emerald-800 font-medium">Liberada disp.</div>
                  <div className="text-lg font-extrabold text-emerald-950">{String(l.liberada_disponible)}</div>
                </div>
                <div className="p-2 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-rose-800 font-medium">Descartada</div>
                  <div className="text-lg font-extrabold text-rose-950">{String(l.descartada)}</div>
                </div>
                <div className="p-2 rounded-xl bg-sky-50 border border-sky-200">
                  <div className="text-sky-800 font-medium">Expedido</div>
                  <div className="text-lg font-extrabold text-sky-950">{String(l.entregada)}</div>
                  <div className="text-[10px] text-sky-900 mt-0.5">
                    Recib.: {String(l.recibido_total ?? 0)} · Pend.: {String(l.pendiente_recepcion_total ?? 0)}
                    {Number(l.divergencia_total ?? 0) > 0 ? ` · Div.: ${String(l.divergencia_total)}` : ""}
                  </div>
                </div>
              </div>

              {retentionLotId === String(l.lot_id) && (
                <form
                  onSubmit={(e) => void handleToggleRetention(e, String(l.lot_id), !isRetained)}
                  className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2"
                >
                  <div className="text-xs font-bold text-rose-950">
                    {isRetained
                      ? `Levantar retención en ${String(l.lot_code)}`
                      : `Retener lote ${String(l.lot_code)} (bloqueará toda expedición)`}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      required
                      minLength={3}
                      value={retentionReason}
                      onChange={(e) => setRetentionReason(e.target.value)}
                      placeholder="Motivo obligatorio"
                      className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-xs sm:text-sm"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold"
                    >
                      Confirmar en el servidor
                    </button>
                    <button
                      type="button"
                      onClick={() => setRetentionLotId(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}

              {activeLotId === String(l.lot_id) && (
                <form
                  onSubmit={handleQualityMovement}
                  className="p-3.5 rounded-xl bg-slate-50 border border-emerald-200 space-y-2.5"
                >
                  <div className="text-xs font-bold text-emerald-900">
                    Registrar movimiento de calidad en {String(l.lot_code)}{" "}
                    {!isOnline && <span className="text-amber-700">(Requiere conexión en línea)</span>}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={movType}
                      onChange={(e) => setMovType(e.target.value as typeof movType)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm bg-white"
                    >
                      <option value="liberacion">Liberación (Evaluación → Liberada)</option>
                      <option value="descarte_evaluacion">Descarte desde Evaluación</option>
                      <option value="descarte_liberado">Descarte desde Liberada</option>
                      <option value="ajuste">Ajuste autorizado (+ Evaluación)</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      required
                      value={movQty}
                      onChange={(e) => setMovQty(e.target.value)}
                      placeholder="Cantidad"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
                    />
                    <input
                      required={movType !== "liberacion"}
                      value={movReason}
                      onChange={(e) => setMovReason(e.target.value)}
                      placeholder={movType === "liberacion" ? "Observación (opcional)" : "Motivo obligatorio"}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold"
                    >
                      Confirmar en el servidor
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveLotId(null)}
                      className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </section>

      {/* Immutable Movements & Reversals */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900">
          Libro inmutable de movimientos y estornos explícitos
        </h2>
        <div className="divide-y divide-slate-100 text-xs sm:text-sm">
          {movements.slice(0, 25).map((m) => {
            const creator = m.creator as AnyObj | null;
            const reversible =
              canQuality &&
              m.movement_type !== "entrada" &&
              m.movement_type !== "estorno";
            return (
              <div key={String(m.id)} className="py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold uppercase text-slate-900">{String(m.movement_type)}</span> · Cant:{" "}
                    <strong>{String(m.quantity)}</strong> · {String(m.reason ?? "—")}
                    <div className="text-xs text-slate-500">
                      Autor: {String(creator?.full_name ?? "—")} · Evento: {formatAsuncionDateTime(String(m.occurred_at))} · Registro:{" "}
                      {formatAsuncionDateTime(String(m.recorded_at))}
                    </div>
                  </div>
                  {reversible && (
                    <button
                      type="button"
                      onClick={() => {
                        setReverseMovId(String(m.id));
                        setReverseReason("");
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-800 hover:bg-rose-50 text-xs font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Estornar
                    </button>
                  )}
                </div>

                {reverseMovId === String(m.id) && (
                  <form onSubmit={handleReverse} className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap gap-2">
                    <input
                      required
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      placeholder="Motivo explícito del estorno (el registro original se preserva)"
                      className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg border border-rose-300 text-xs bg-white"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold"
                    >
                      Confirmar estorno en línea
                    </button>
                    <button
                      type="button"
                      onClick={() => setReverseMovId(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      Cancelar
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
