"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Sprout } from "lucide-react";
import { asuncionInputToUtcIso, formatAsuncionDateTime, utcToAsuncionInputValue } from "@/domain/time";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

type AnyObj = Record<string, unknown>;

export function MothersClient({ userRole }: { userRole: UserRole }) {
  const [mothers, setMothers] = useState<AnyObj[]>([]);
  const [history, setHistory] = useState<AnyObj[]>([]);
  const [genetics, setGenetics] = useState<AnyObj[]>([]);
  const [sectors, setSectors] = useState<AnyObj[]>([]);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Create form
  const [code, setCode] = useState("");
  const [geneticId, setGeneticId] = useState("");
  const [sectorId, setSectorId] = useState("");
  const [registeredAt, setRegisteredAt] = useState(() => utcToAsuncionInputValue());
  const [status, setStatus] = useState("activa");
  const [notes, setNotes] = useState("");

  // Update sector/status form
  const [editId, setEditId] = useState<string | null>(null);
  const [editSector, setEditSector] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editReason, setEditReason] = useState("");

  const load = useCallback(async () => {
    const [mRes, cRes] = await Promise.all([
      fetch("/api/mothers", { cache: "no-store" }),
      fetch("/api/catalogs", { cache: "no-store" }),
    ]);
    if (mRes.ok) {
      const mj = (await mRes.json()) as { mother_plants: AnyObj[]; recent_history: AnyObj[] };
      setMothers(mj.mother_plants ?? []);
      setHistory(mj.recent_history ?? []);
    }
    if (cRes.ok) {
      const cj = (await cRes.json()) as { genetics: AnyObj[]; sectors: AnyObj[] };
      setGenetics(cj.genetics ?? []);
      setSectors(cj.sectors ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/mothers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        genetic_id: geneticId,
        sector_id: sectorId,
        registered_at: asuncionInputToUtcIso(registeredAt),
        status,
        notes: notes || null,
      }),
    });
    const j = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMessage({ type: "err", text: j.error ?? "Error al registrar planta madre." });
      return;
    }
    setMessage({ type: "ok", text: "Guardado en el servidor: planta madre registrada con QR único." });
    setCode("");
    setNotes("");
    await load();
  }

  async function handleStateUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editId) return;
    setMessage(null);
    const res = await fetch(`/api/mothers/${editId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        new_sector_id: editSector || null,
        new_status: editStatus || null,
        reason: editReason,
        occurred_at: new Date().toISOString(),
      }),
    });
    const j = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMessage({ type: "err", text: j.error ?? "No se pudo actualizar." });
      return;
    }
    setMessage({ type: "ok", text: "Guardado en el servidor: cambio registrado en el historial inmutable." });
    setEditId(null);
    setEditReason("");
    await load();
  }

  const canCreate = canPerform(userRole, PERMISSIONS.createMotherPlant);
  const canChangeStatus = canPerform(userRole, PERMISSIONS.changeMotherPlantStatus);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Sprout className="w-6 h-6 text-emerald-700" />
          Plantas Madre (Matrices)
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Cada planta madre tiene código único, QR sin datos personales e historial inmutable de cambios de sector y estado.
        </p>
      </div>

      {message && (
        <div
          className={`p-3 rounded-xl text-sm border ${
            message.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {canCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3"
        >
          <h2 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-emerald-700" />
            Registrar nueva planta madre
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Código único (ej. M-DEMO-003)"
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <select
              required
              value={geneticId}
              onChange={(e) => setGeneticId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="">Seleccionar genética...</option>
              {genetics.map((g) => (
                <option key={String(g.id)} value={String(g.id)}>
                  {String(g.code)} — {String(g.name)}
                </option>
              ))}
            </select>
            <select
              required
              value={sectorId}
              onChange={(e) => setSectorId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="">Seleccionar sector...</option>
              {sectors.map((s) => (
                <option key={String(s.id)} value={String(s.id)}>
                  {String(s.code)} — {String(s.name)}
                </option>
              ))}
            </select>
            <input
              type="datetime-local"
              value={registeredAt}
              onChange={(e) => setRegisteredAt(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="activa">Activa</option>
              <option value="en_cuarentena">En cuarentena</option>
              <option value="inactiva">Inactiva</option>
              <option value="descartada">Descartada</option>
            </select>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observación (opcional)"
              className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white text-sm font-semibold"
          >
            Guardar planta madre
          </button>
        </form>
      )}

      {/* List */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {mothers.map((mp) => {
          const gen = mp.genetics as AnyObj | null;
          const sec = mp.sectors as AnyObj | null;
          const stats = mp.stats as { lot_count: number; total_initial: number; total_delivered: number };
          const limitEval = mp.limit_evaluation as { configured: boolean; displayText: string };
          return (
            <div key={String(mp.id)} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link
                    href={`/q/${encodeURIComponent(String(mp.code))}`}
                    className="text-base font-extrabold text-emerald-800 hover:underline"
                  >
                    {String(mp.code)}
                  </Link>
                  <div className="text-xs text-slate-500">QR: {String(mp.qr_code)}</div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900">
                  {String(mp.status)}
                </span>
              </div>

              <div className="text-xs sm:text-sm text-slate-700 space-y-0.5">
                <div>
                  <strong>Genética:</strong> {String(gen?.code ?? "")} — {String(gen?.name ?? "")}
                </div>
                <div>
                  <strong>Sector actual:</strong> {String(sec?.code ?? "")} — {String(sec?.name ?? "")}
                </div>
                <div>
                  <strong>Alta:</strong> {formatAsuncionDateTime(String(mp.registered_at))}
                </div>
                <div>
                  <strong>Conteo real acumulado:</strong> {stats.total_initial} plantines ({stats.lot_count} lotes, {stats.total_delivered} entregados)
                </div>
                <div>
                  <strong>Límite referencial:</strong>{" "}
                  {limitEval.configured ? (
                    <span>{limitEval.displayText}</span>
                  ) : (
                    <span className="italic text-slate-500">Sin límite configurado</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href={`/q/${encodeURIComponent(String(mp.code))}`}
                  className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-900 text-xs font-semibold hover:bg-emerald-100"
                >
                  Abrir ficha / línea de tiempo
                </Link>
                {canChangeStatus && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditId(String(mp.id));
                      setEditSector(String(mp.sector_id));
                      setEditStatus(String(mp.status));
                      setEditReason("");
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                  >
                    Cambiar sector / estado
                  </button>
                )}
              </div>

              {editId === String(mp.id) && (
                <form onSubmit={handleStateUpdate} className="mt-2 p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {userRole === "admin" && (
                      <select
                        value={editSector}
                        onChange={(e) => setEditSector(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        {sectors.map((s) => (
                          <option key={String(s.id)} value={String(s.id)}>
                            {String(s.code)} — {String(s.name)}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="activa">Activa</option>
                      <option value="en_cuarentena">En cuarentena</option>
                      <option value="inactiva">Inactiva</option>
                      <option value="descartada">Descartada</option>
                    </select>
                  </div>
                  <input
                    required
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Motivo del cambio (obligatorio para historial)"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
                    >
                      Confirmar cambio
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditId(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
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

      {/* Immutable History */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-2">
        <h2 className="font-bold text-slate-900 text-sm sm:text-base">
          Historial reciente de cambios de sector y estado (inmutable)
        </h2>
        <div className="divide-y divide-slate-100 text-xs sm:text-sm">
          {history.map((h) => {
            const prevSec = h.prev_sector as AnyObj | null;
            const nextSec = h.next_sector as AnyObj | null;
            const rec = h.recorder as AnyObj | null;
            return (
              <div key={String(h.id)} className="py-2 flex flex-wrap justify-between gap-2">
                <div>
                  <strong className="uppercase">{String(h.change_type)}</strong> · Sector:{" "}
                  {String(prevSec?.code ?? "—")} → {String(nextSec?.code ?? "—")} · Estado:{" "}
                  {String(h.previous_status ?? "—")} → {String(h.new_status ?? "—")}
                  <div className="text-xs text-slate-600">
                    Motivo: {String(h.reason ?? "—")} · Por: {String(rec?.full_name ?? "—")}
                  </div>
                </div>
                <div className="text-xs text-slate-500">
                  Evento: {formatAsuncionDateTime(String(h.occurred_at))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
