import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { toCsv } from "@/domain/csv";
import { formatAsuncionDateTime } from "@/domain/time";

/**
 * Exports a filtered CSV extract of traceability movements & deliveries
 * filtered by period (from, to), lot code, producer id/code, or state/movement_type.
 */
export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const lotCode = searchParams.get("lot")?.trim().toUpperCase();
  const producerFilter = searchParams.get("producer")?.trim().toUpperCase();
  const statusFilter = searchParams.get("status")?.trim();

  let movQuery = ctx.supabase
    .from("lot_movements")
    .select(`
      id,
      movement_type,
      quantity,
      delta_en_evaluacion,
      delta_liberada_disponible,
      delta_descartada,
      delta_entregada,
      reason,
      occurred_at,
      recorded_at,
      creator:profiles!lot_movements_created_by_fkey(full_name),
      seedling_lots(
        code,
        qr_code,
        mother_plants(
          code,
          genetics(code, name)
        ),
        sectors(code, name, greenhouses(code, name))
      ),
      delivery_items(
        quantity,
        deliveries(
          code,
          receipt_reference,
          status,
          producers(code, name)
        )
      )
    `)
    .order("occurred_at", { ascending: false })
    .limit(2000);

  if (from) movQuery = movQuery.gte("occurred_at", `${from}T00:00:00Z`);
  if (to) movQuery = movQuery.lte("occurred_at", `${to}T23:59:59Z`);

  const { data, error } = await movQuery;
  if (error) return mapDbErrorToResponse(error);

  type RowObj = Record<string, unknown>;
  const unwrap = (v: unknown): RowObj | null => {
    if (!v) return null;
    return (Array.isArray(v) ? v[0] : v) as RowObj | null;
  };

  const rows: Array<Array<unknown>> = [];
  for (const m of (data ?? []) as RowObj[]) {
    const lot = unwrap(m.seedling_lots);
    const mp = unwrap(lot?.mother_plants);
    const gen = unwrap(mp?.genetics);
    const sec = unwrap(lot?.sectors);
    const gh = unwrap(sec?.greenhouses);
    const di = unwrap(m.delivery_items);
    const del = unwrap(di?.deliveries);
    const prod = unwrap(del?.producers);
    const creator = unwrap(m.creator);

    const lCode = String(lot?.code ?? "");
    const pCode = String(prod?.code ?? "");
    const pName = String(prod?.name ?? "");
    const movType = String(m.movement_type ?? "");

    if (lotCode && !lCode.toUpperCase().includes(lotCode)) continue;
    if (
      producerFilter &&
      !pCode.toUpperCase().includes(producerFilter) &&
      !pName.toUpperCase().includes(producerFilter)
    ) {
      continue;
    }
    if (statusFilter) {
      if (statusFilter === "en_evaluacion" && Number(m.delta_en_evaluacion) === 0) continue;
      if (statusFilter === "liberada_disponible" && Number(m.delta_liberada_disponible) === 0) continue;
      if (statusFilter === "descartada" && Number(m.delta_descartada) === 0) continue;
      if (statusFilter === "entregada" && Number(m.delta_entregada) === 0) continue;
      if (
        !["en_evaluacion", "liberada_disponible", "descartada", "entregada"].includes(statusFilter) &&
        movType !== statusFilter
      ) {
        continue;
      }
    }

    rows.push([
      formatAsuncionDateTime(String(m.occurred_at)),
      formatAsuncionDateTime(String(m.recorded_at)),
      lCode,
      String(mp?.code ?? ""),
      `${String(gen?.code ?? "")} - ${String(gen?.name ?? "")}`.trim(),
      `${String(gh?.code ?? "")}/${String(sec?.code ?? "")}`,
      movType,
      Number(m.quantity ?? 0),
      Number(m.delta_en_evaluacion ?? 0),
      Number(m.delta_liberada_disponible ?? 0),
      Number(m.delta_descartada ?? 0),
      Number(m.delta_entregada ?? 0),
      String(del?.code ?? ""),
      String(del?.receipt_reference ?? ""),
      pCode ? `${pCode} - ${pName}` : "",
      String(creator?.full_name ?? ""),
      String(m.reason ?? ""),
    ]);
  }

  const headers = [
    "Fecha/Hora Evento (Asunción)",
    "Fecha/Hora Registro (Asunción)",
    "Lote",
    "Planta Madre",
    "Genética",
    "Ubicación",
    "Tipo Movimiento",
    "Cantidad",
    "Delta En Evaluación",
    "Delta Liberada Disp.",
    "Delta Descartada",
    "Delta Entregada",
    "Entrega",
    "Comprobante",
    "Productor",
    "Responsable",
    "Motivo / Observación",
  ];

  const csv = toCsv(headers, rows);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="extracto-trazabilidad-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
