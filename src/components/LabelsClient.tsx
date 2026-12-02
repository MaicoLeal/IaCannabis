"use client";

import React, { useEffect, useState } from "react";
import { Printer, QrCode } from "lucide-react";

interface LabelItem {
  kind: "Planta Madre" | "Lote" | "Entrega";
  code: string;
  qrCode: string;
  subtitle: string;
}

export function LabelsClient() {
  const [items, setItems] = useState<LabelItem[]>([]);
  const [filterKind, setFilterKind] = useState<string>("all");

  useEffect(() => {
    async function load() {
      const [mRes, lRes, dRes] = await Promise.all([
        fetch("/api/mothers", { cache: "no-store" }),
        fetch("/api/lots", { cache: "no-store" }),
        fetch("/api/deliveries", { cache: "no-store" }),
      ]);

      const collected: LabelItem[] = [];
      if (mRes.ok) {
        const mj = (await mRes.json()) as {
          mother_plants: Array<{ code: string; qr_code: string; genetics?: { code?: string } }>;
        };
        for (const m of mj.mother_plants ?? []) {
          collected.push({
            kind: "Planta Madre",
            code: m.code,
            qrCode: m.qr_code,
            subtitle: `Genética ${m.genetics?.code ?? "—"}`,
          });
        }
      }
      if (lRes.ok) {
        const lj = (await lRes.json()) as {
          lots: Array<{ lot_code: string; lot_qr_code: string; mother_plant_code: string; genetic_code: string }>;
        };
        for (const l of lj.lots ?? []) {
          collected.push({
            kind: "Lote",
            code: l.lot_code,
            qrCode: l.lot_qr_code,
            subtitle: `Madre ${l.mother_plant_code} · ${l.genetic_code}`,
          });
        }
      }
      if (dRes.ok) {
        const dj = (await dRes.json()) as {
          deliveries: Array<{ code: string; qr_code: string; receipt_reference: string }>;
        };
        for (const d of dj.deliveries ?? []) {
          collected.push({
            kind: "Entrega",
            code: d.code,
            qrCode: d.qr_code,
            subtitle: `Comp. ${d.receipt_reference}`,
          });
        }
      }
      setItems(collected);
    }
    void load();
  }, []);

  const visible =
    filterKind === "all" ? items : items.filter((it) => it.kind === filterKind);

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <QrCode className="w-6 h-6 text-emerald-700" />
            Etiquetas QR para Impresión
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Cada etiqueta contiene únicamente el enlace de código opaco (`/q/...`), sin datos personales. Exige inicio de sesión al escanear.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
          >
            <option value="all">Todas ({items.length})</option>
            <option value="Planta Madre">Plantas Madre</option>
            <option value="Lote">Lotes</option>
            <option value="Entrega">Entregas</option>
          </select>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white text-sm font-semibold"
          >
            <Printer className="w-4 h-4" />
            Imprimir etiquetas
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {visible.map((item) => (
          <div
            key={`${item.kind}-${item.qrCode}`}
            className="print-card bg-white rounded-xl border border-slate-300 p-3 text-center space-y-1.5 shadow-sm"
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
              {item.kind}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/qr?code=${encodeURIComponent(item.qrCode)}`}
              alt={`QR ${item.code}`}
              className="w-32 h-32 mx-auto"
            />
            <div className="font-mono font-extrabold text-sm text-slate-900">{item.code}</div>
            <div className="text-[11px] text-slate-600 truncate">{item.subtitle}</div>
            <div className="text-[9px] text-slate-400 font-mono">{item.qrCode}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
