"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Database } from "lucide-react";
import type { UserRole } from "@/domain/types";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

type AnyObj = Record<string, unknown>;

export function CatalogsClient({ userRole }: { userRole: UserRole }) {
  const [data, setData] = useState<{
    greenhouses: AnyObj[];
    sectors: AnyObj[];
    genetics: AnyObj[];
    producers: AnyObj[];
    operational_limits: AnyObj[];
  }>({
    greenhouses: [],
    sectors: [],
    genetics: [],
    producers: [],
    operational_limits: [],
  });
  const [mothers, setMothers] = useState<AnyObj[]>([]);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Forms
  const [ghCode, setGhCode] = useState("");
  const [ghName, setGhName] = useState("");
  const [secGh, setSecGh] = useState("");
  const [secCode, setSecCode] = useState("");
  const [secName, setSecName] = useState("");
  const [genCode, setGenCode] = useState("");
  const [genName, setGenName] = useState("");
  const [genOrigin, setGenOrigin] = useState("");
  const [prodCode, setProdCode] = useState("");
  const [prodName, setProdName] = useState("");
  const [prodZone, setProdZone] = useState("");

  // Operational limit form
  const [limScope, setLimScope] = useState<"organization" | "genetic" | "mother_plant">("mother_plant");
  const [limTarget, setLimTarget] = useState("");
  const [limValue, setLimValue] = useState("");
  const [limUnit, setLimUnit] = useState("plantines");
  const [limFrom, setLimFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [limTo, setLimTo] = useState("");
  const [limRef, setLimRef] = useState("");

  const load = useCallback(async () => {
    const [cRes, mRes] = await Promise.all([
      fetch("/api/catalogs", { cache: "no-store" }),
      fetch("/api/mothers", { cache: "no-store" }),
    ]);
    if (cRes.ok) setData(await cRes.json());
    if (mRes.ok) setMothers(((await mRes.json()) as { mother_plants: AnyObj[] }).mother_plants ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function postCatalog(payload: Record<string, unknown>, onOk: () => void) {
    setMsg(null);
    const res = await fetch("/api/catalogs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const j = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMsg({ type: "err", text: j.error ?? "No se pudo guardar." });
      return;
    }
    setMsg({ type: "ok", text: "Guardado en el servidor." });
    onOk();
    await load();
  }

  const isAdmin = canPerform(userRole, PERMISSIONS.manageCatalogs);
  const canLimits = canPerform(userRole, PERMISSIONS.configureLimits);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Database className="w-6 h-6 text-emerald-700" />
          Catálogos Base y Límites Referenciales
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Invernaderos, sectores, genéticas (con origen documental opcional), productores y límites referenciales opcionales.
        </p>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl text-sm border ${
            msg.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Greenhouses */}
        <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h2 className="font-bold text-slate-900">Invernaderos ({data.greenhouses.length})</h2>
          {isAdmin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postCatalog({ entity: "greenhouse", code: ghCode, name: ghName }, () => {
                  setGhCode("");
                  setGhName("");
                });
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                required
                value={ghCode}
                onChange={(e) => setGhCode(e.target.value)}
                placeholder="Código (ej. INV-C)"
                className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
              />
              <input
                required
                value={ghName}
                onChange={(e) => setGhName(e.target.value)}
                placeholder="Nombre del invernadero"
                className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
              />
              <button className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold">
                Agregar
              </button>
            </form>
          )}
          <div className="divide-y divide-slate-100 text-xs sm:text-sm">
            {data.greenhouses.map((g) => (
              <div key={String(g.id)} className="py-1.5 flex justify-between">
                <span>
                  <strong>{String(g.code)}</strong> — {String(g.name)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Sectors */}
        <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h2 className="font-bold text-slate-900">Sectores ({data.sectors.length})</h2>
          {isAdmin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postCatalog(
                  { entity: "sector", greenhouse_id: secGh, code: secCode, name: secName },
                  () => {
                    setSecCode("");
                    setSecName("");
                  }
                );
              }}
              className="flex flex-wrap gap-2"
            >
              <select
                required
                value={secGh}
                onChange={(e) => setSecGh(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm bg-white"
              >
                <option value="">Invernadero...</option>
                {data.greenhouses.map((g) => (
                  <option key={String(g.id)} value={String(g.id)}>
                    {String(g.code)}
                  </option>
                ))}
              </select>
              <input
                required
                value={secCode}
                onChange={(e) => setSecCode(e.target.value)}
                placeholder="Código (ej. SEC-C1)"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
              />
              <input
                required
                value={secName}
                onChange={(e) => setSecName(e.target.value)}
                placeholder="Nombre del sector"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
              />
              <button className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold">
                Agregar
              </button>
            </form>
          )}
          <div className="divide-y divide-slate-100 text-xs sm:text-sm">
            {data.sectors.map((s) => {
              const gh = s.greenhouses as AnyObj | null;
              return (
                <div key={String(s.id)} className="py-1.5 flex justify-between">
                  <span>
                    <strong>{String(s.code)}</strong> — {String(s.name)}
                  </span>
                  <span className="text-slate-500">{String(gh?.code ?? "")}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Genetics */}
        <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h2 className="font-bold text-slate-900">Genéticas ({data.genetics.length})</h2>
          {isAdmin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postCatalog(
                  {
                    entity: "genetic",
                    code: genCode,
                    name: genName,
                    documentary_origin: genOrigin || null,
                  },
                  () => {
                    setGenCode("");
                    setGenName("");
                    setGenOrigin("");
                  }
                );
              }}
              className="space-y-2"
            >
              <div className="flex flex-wrap gap-2">
                <input
                  required
                  value={genCode}
                  onChange={(e) => setGenCode(e.target.value)}
                  placeholder="Código genética"
                  className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
                <input
                  required
                  value={genName}
                  onChange={(e) => setGenName(e.target.value)}
                  placeholder="Nombre variedad / genética"
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={genOrigin}
                  onChange={(e) => setGenOrigin(e.target.value)}
                  placeholder="Origen documental (si disponible)"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
                <button className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold">
                  Agregar genética
                </button>
              </div>
            </form>
          )}
          <div className="divide-y divide-slate-100 text-xs sm:text-sm">
            {data.genetics.map((g) => (
              <div key={String(g.id)} className="py-1.5">
                <strong>{String(g.code)}</strong> — {String(g.name)}
                <div className="text-xs text-slate-500">
                  Origen doc.: {String(g.documentary_origin ?? "Sin documento informado")}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Producers */}
        <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <h2 className="font-bold text-slate-900">Productores registrados ({data.producers.length})</h2>
          {isAdmin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postCatalog(
                  {
                    entity: "producer",
                    code: prodCode,
                    name: prodName,
                    community_or_zone: prodZone || null,
                  },
                  () => {
                    setProdCode("");
                    setProdName("");
                    setProdZone("");
                  }
                );
              }}
              className="space-y-2"
            >
              <div className="flex flex-wrap gap-2">
                <input
                  required
                  value={prodCode}
                  onChange={(e) => setProdCode(e.target.value)}
                  placeholder="Código productor"
                  className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
                <input
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="Nombre del productor / finca"
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={prodZone}
                  onChange={(e) => setProdZone(e.target.value)}
                  placeholder="Comunidad / zona (opcional)"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
                />
                <button className="px-3 py-1.5 rounded-lg bg-[#146c43] text-white text-xs font-semibold">
                  Agregar productor
                </button>
              </div>
            </form>
          )}
          <div className="divide-y divide-slate-100 text-xs sm:text-sm">
            {data.producers.map((p) => (
              <div key={String(p.id)} className="py-1.5">
                <strong>{String(p.code)}</strong> — {String(p.name)}
                {Boolean(p.community_or_zone) && (
                  <span className="text-slate-500"> · {String(p.community_or_zone)}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Operational Limits (Optional Reference) */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 shadow-sm">
        <div>
          <h2 className="font-bold text-slate-900">
            Límites operacionales / documentales opcionales ({data.operational_limits.length})
          </h2>
          <p className="text-xs text-slate-600">
            Referencia opcional con vigencia, origen y responsable. Sin configuración se muestra &ldquo;Sin límite configurado&rdquo;. Nunca sustituye el conteo real.
          </p>
        </div>

        {canLimits && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void postCatalog(
                {
                  entity: "operational_limit",
                  scope_type: limScope,
                  genetic_id: limScope === "genetic" ? limTarget : null,
                  mother_plant_id: limScope === "mother_plant" ? limTarget : null,
                  limit_value: Number(limValue),
                  limit_unit: limUnit,
                  valid_from: limFrom,
                  valid_to: limTo || null,
                  source_reference: limRef,
                },
                () => {
                  setLimValue("");
                  setLimRef("");
                }
              );
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
          >
            <select
              value={limScope}
              onChange={(e) => {
                setLimScope(e.target.value as typeof limScope);
                setLimTarget("");
              }}
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm bg-white"
            >
              <option value="mother_plant">Por Planta Madre</option>
              <option value="genetic">Por Genética</option>
              <option value="organization">General Organización</option>
            </select>

            {limScope !== "organization" && (
              <select
                required
                value={limTarget}
                onChange={(e) => setLimTarget(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm bg-white"
              >
                <option value="">Seleccionar...</option>
                {(limScope === "mother_plant" ? mothers : data.genetics).map((item) => (
                  <option key={String(item.id)} value={String(item.id)}>
                    {String(item.code)}
                  </option>
                ))}
              </select>
            )}

            <input
              type="number"
              min={1}
              step="any"
              required
              value={limValue}
              onChange={(e) => setLimValue(e.target.value)}
              placeholder="Valor límite"
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <input
              required
              value={limUnit}
              onChange={(e) => setLimUnit(e.target.value)}
              placeholder="Unidad (ej. plantines)"
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <input
              type="date"
              required
              value={limFrom}
              onChange={(e) => setLimFrom(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <input
              type="date"
              value={limTo}
              onChange={(e) => setLimTo(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <input
              required
              value={limRef}
              onChange={(e) => setLimRef(e.target.value)}
              placeholder="Origen / referencia documental"
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <button className="px-3 py-2 rounded-lg bg-[#146c43] text-white text-xs sm:text-sm font-semibold">
              Guardar límite referencial
            </button>
          </form>
        )}

        <div className="divide-y divide-slate-100 text-xs sm:text-sm">
          {data.operational_limits.length === 0 ? (
            <p className="text-slate-500 italic">Sin límite configurado</p>
          ) : (
            data.operational_limits.map((l) => {
              const mp = l.mother_plants as AnyObj | null;
              const gen = l.genetics as AnyObj | null;
              const prof = l.profiles as AnyObj | null;
              return (
                <div key={String(l.id)} className="py-2 flex flex-wrap justify-between gap-2">
                  <div>
                    <strong>
                      {String(l.limit_value)} {String(l.limit_unit)}
                    </strong>{" "}
                    ({String(l.scope_type)}
                    {mp ? `: ${String(mp.code)}` : ""}
                    {gen ? `: ${String(gen.code)}` : ""}) · Origen: {String(l.source_reference)}
                    <div className="text-xs text-slate-500">
                      Vigencia: {String(l.valid_from)} → {String(l.valid_to ?? "sin vencimiento")} · Responsable:{" "}
                      {String(prof?.full_name ?? "—")}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
