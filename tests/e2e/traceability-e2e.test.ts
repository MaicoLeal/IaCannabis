import { afterAll, beforeAll, describe, expect, it } from "vitest";
import dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client as PgClient } from "pg";

// E2E tests run strictly against the isolated meeting/test DB (.env.reunion.local)
// so the operational database (.env.local) remains free of fictional/test data.
dotenv.config({ path: ".env.reunion.local", override: true });
dotenv.config();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const DATABASE_URL = process.env.DATABASE_URL!;

async function signInAs(email: string, password: string): Promise<SupabaseClient> {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    throw new Error(`Sign-in failed for ${email}: ${error.message}`);
  }
  return client;
}

describe("E2E: Full Traceability, Security (RBAC/RLS), Concurrency, Idempotency & Immutability", () => {
  const runId = Date.now().toString().slice(-6);
  let adminA: SupabaseClient;
  let operadorA: SupabaseClient;
  let calidadA: SupabaseClient;
  let consultaA: SupabaseClient;
  let adminB: SupabaseClient;
  let pg: PgClient;

  // Shared state across ordered E2E flow
  let orgAId = "";
  let sectorA1Id = "";
  let sectorA2Id = "";
  let producer1Id = "";
  let producer2Id = "";
  let geneticId = "";
  let motherId = "";
  let motherQr = "";
  let lotAId = "";
  let lotBId = "";
  let delivery1Id = "";
  let delivery2Id = "";
  let releaseMovementId = "";

  beforeAll(async () => {
    adminA = await signInAs("admin@agronorte-demo.local", "DemoAgronorte2026!");
    operadorA = await signInAs("operador@agronorte-demo.local", "DemoAgronorte2026!");
    calidadA = await signInAs("calidad@agronorte-demo.local", "DemoAgronorte2026!");
    consultaA = await signInAs("consulta@agronorte-demo.local", "DemoAgronorte2026!");
    adminB = await signInAs("admin@sur-demo.local", "DemoSur2026!");

    pg = new PgClient({ connectionString: DATABASE_URL });
    await pg.connect();

    const { data: prof } = await adminA
      .from("profiles")
      .select("organization_id")
      .eq("email", "admin@agronorte-demo.local")
      .single();
    orgAId = prof!.organization_id;

    const { data: sectors } = await adminA.from("sectors").select("id, code").order("code");
    sectorA1Id = sectors!.find((s) => s.code === "SEC-A1")!.id;
    sectorA2Id = sectors!.find((s) => s.code === "SEC-A2")!.id;

    const { data: producers } = await adminA.from("producers").select("id, code").order("code");
    producer1Id = producers!.find((p) => p.code === "PROD-DEMO-01")!.id;
    producer2Id = producers!.find((p) => p.code === "PROD-DEMO-02")!.id;
  });

  afterAll(async () => {
    await pg.end();
  });

  it("1. Happy path: Admin registers genetics & mother plant, verifies QR & immutable history", async () => {
    const genCode = `GEN-E2E-${runId}`;
    const { data: gen, error: genErr } = await adminA
      .from("genetics")
      .insert({
        organization_id: orgAId,
        code: genCode,
        name: `Genética E2E ${runId}`,
        documentary_origin: `Doc Ficticio E2E-${runId}`,
      })
      .select()
      .single();
    expect(genErr).toBeNull();
    geneticId = gen!.id;

    const motherCode = `M-E2E-${runId}`;
    const { data: mp, error: mpErr } = await adminA.rpc("rpc_create_mother_plant", {
      p_code: motherCode,
      p_genetic_id: geneticId,
      p_sector_id: sectorA1Id,
      p_registered_at: "2026-11-20T12:00:00Z",
      p_status: "activa",
      p_notes: "Planta madre ficticia E2E",
    });
    expect(mpErr).toBeNull();
    motherId = mp.id;
    motherQr = mp.qr_code;
    expect(motherQr).toBe(`MP-${motherCode}`);

    // Change sector and verify immutable history has 2 rows (registro + cambio_sector)
    const { error: moveErr } = await adminA.rpc("rpc_update_mother_plant_state", {
      p_mother_plant_id: motherId,
      p_new_sector_id: sectorA2Id,
      p_new_status: "activa",
      p_reason: "Traslado de prueba E2E",
      p_occurred_at: "2026-11-21T13:00:00Z",
    });
    expect(moveErr).toBeNull();

    const { data: hist } = await operadorA
      .from("mother_plant_history")
      .select("change_type, previous_sector_id, new_sector_id")
      .eq("mother_plant_id", motherId)
      .order("occurred_at", { ascending: true });
    expect(hist).toHaveLength(2);
    expect(hist![0].change_type).toBe("registro");
    expect(hist![1].change_type).toBe("cambio_sector");
    expect(hist![1].previous_sector_id).toBe(sectorA1Id);
    expect(hist![1].new_sector_id).toBe(sectorA2Id);
  });

  it("2. Operator looks up QR, records activity & measurement with distinct occurred_at vs recorded_at", async () => {
    const { data: foundMp } = await operadorA
      .from("mother_plants")
      .select("id, code, qr_code, genetics(code, name)")
      .eq("qr_code", motherQr)
      .single();
    expect(foundMp?.id).toBe(motherId);

    const occurredIso = "2026-11-22T11:15:00Z";
    const { data: ev1, error: ev1Err } = await operadorA.rpc("rpc_record_trace_event", {
      p_category: "manejo",
      p_event_type: "Poda sanitaria",
      p_target_type: "mother_plant",
      p_target_id: motherId,
      p_occurred_at: occurredIso,
      p_notes: "Actividad E2E",
      p_idempotency_key: `ev-manejo-${runId}`,
    });
    expect(ev1Err).toBeNull();
    expect(ev1.id).toBeTruthy();

    // Replaying same idempotency_key returns replay without duplicate row
    const { data: ev1Replay } = await operadorA.rpc("rpc_record_trace_event", {
      p_category: "manejo",
      p_event_type: "Poda sanitaria",
      p_target_type: "mother_plant",
      p_target_id: motherId,
      p_occurred_at: occurredIso,
      p_notes: "Actividad E2E",
      p_idempotency_key: `ev-manejo-${runId}`,
    });
    expect(ev1Replay.idempotent_replay).toBe(true);
    expect(ev1Replay.id).toBe(ev1.id);

    const { data: ev2, error: ev2Err } = await operadorA.rpc("rpc_record_trace_event", {
      p_category: "medicion",
      p_event_type: "pH sustrato",
      p_target_type: "mother_plant",
      p_target_id: motherId,
      p_occurred_at: "2026-11-22T14:00:00Z",
      p_measurement_value: 6.3,
      p_measurement_unit: "pH",
      p_notes: "Medición manual E2E",
    });
    expect(ev2Err).toBeNull();

    const { data: storedEv } = await operadorA
      .from("trace_events")
      .select("occurred_at, recorded_at, measurement_value, measurement_unit")
      .eq("id", ev2.id)
      .single();
    expect(Number(storedEv!.measurement_value)).toBe(6.3);
    expect(storedEv!.measurement_unit).toBe("pH");
    expect(new Date(storedEv!.occurred_at).toISOString()).toBe("2026-11-22T14:00:00.000Z");
    expect(new Date(storedEv!.recorded_at).getTime()).toBeGreaterThan(
      new Date(storedEv!.occurred_at).getTime()
    );
  });

  it("3. Operator creates 2 lots (1 mother/lot, inherited genetics); Quality does partial release & discard", async () => {
    const { data: lA, error: lAErr } = await operadorA.rpc("rpc_create_seedling_lot", {
      p_code: `L-E2E-A-${runId}`,
      p_mother_plant_id: motherId,
      p_sector_id: sectorA2Id,
      p_initial_quantity: 100,
      p_occurred_at: "2026-11-25T12:00:00Z",
      p_idempotency_key: `lot-a-${runId}`,
    });
    expect(lAErr).toBeNull();
    lotAId = lA.id;

    const { data: lB, error: lBErr } = await operadorA.rpc("rpc_create_seedling_lot", {
      p_code: `L-E2E-B-${runId}`,
      p_mother_plant_id: motherId,
      p_sector_id: sectorA2Id,
      p_initial_quantity: 50,
      p_occurred_at: "2026-11-26T12:00:00Z",
      p_idempotency_key: `lot-b-${runId}`,
    });
    expect(lBErr).toBeNull();
    lotBId = lB.id;

    // Quality releases 70 and discards 10 from Lot A (leaving 20 in evaluation)
    const { data: relA, error: relAErr } = await calidadA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "liberacion",
      p_quantity: 70,
      p_reason: "Aprobación parcial E2E",
      p_idempotency_key: `rel-a-${runId}`,
    });
    expect(relAErr).toBeNull();
    releaseMovementId = relA.movement_id;
    expect(relA.balances).toEqual({
      en_evaluacion: 30,
      liberada_disponible: 70,
      descartada: 0,
      entregada: 0,
    });

    const { data: discA, error: discAErr } = await calidadA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "descarte_evaluacion",
      p_quantity: 10,
      p_reason: "Plantines sin vigor (E2E)",
      p_idempotency_key: `disc-a-${runId}`,
    });
    expect(discAErr).toBeNull();
    expect(discA.balances).toEqual({
      en_evaluacion: 20,
      liberada_disponible: 70,
      descartada: 10,
      entregada: 0,
    });

    // Release 30 from Lot B
    const { error: relBErr } = await calidadA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotBId,
      p_movement_type: "liberacion",
      p_quantity: 30,
      p_reason: "Aprobación parcial lote B",
      p_idempotency_key: `rel-b-${runId}`,
    });
    expect(relBErr).toBeNull();
  });

  it("4. Operator registers 2 deliveries (incl. multi-lot) and proves bidirectional origin", async () => {
    // Delivery 1: 30 from Lot A -> Producer 1
    const { data: d1, error: d1Err } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-E2E-1-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: `COMP-E2E-1-${runId}`,
      p_items: [{ lot_id: lotAId, quantity: 30 }],
      p_occurred_at: "2026-11-28T13:00:00Z",
      p_idempotency_key: `del-1-${runId}`,
    });
    expect(d1Err).toBeNull();
    delivery1Id = d1.id;

    // Delivery 2 (multi-lot): 25 from Lot A + 20 from Lot B -> Producer 2
    const { data: d2, error: d2Err } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-E2E-2-${runId}`,
      p_producer_id: producer2Id,
      p_receipt_reference: `COMP-E2E-2-${runId}`,
      p_items: [
        { lot_id: lotAId, quantity: 25 },
        { lot_id: lotBId, quantity: 20 },
      ],
      p_occurred_at: "2026-11-29T14:00:00Z",
      p_idempotency_key: `del-2-${runId}`,
    });
    expect(d2Err).toBeNull();
    delivery2Id = d2.id;
    expect(d2.items).toHaveLength(2);

    // Open Delivery 2 and prove full provenance back to lots, mother plant, and genetics
    const { data: del2Trace } = await consultaA
      .from("delivery_items")
      .select("quantity, seedling_lots(code, mother_plants(id, code, genetics(id, code)))")
      .eq("delivery_id", delivery2Id);

    expect(del2Trace).toHaveLength(2);
    for (const item of del2Trace!) {
      const lotRel = Array.isArray(item.seedling_lots)
        ? item.seedling_lots[0]
        : item.seedling_lots;
      const mpRel = Array.isArray(lotRel?.mother_plants)
        ? lotRel.mother_plants[0]
        : lotRel?.mother_plants;
      const genRel = Array.isArray(mpRel?.genetics) ? mpRel.genetics[0] : mpRel?.genetics;
      expect(mpRel?.id).toBe(motherId);
      expect(genRel?.id).toBe(geneticId);
    }

    // Verify reconciled balances on Lot A (100 = 20 eval + 15 lib + 10 desc + 55 ent)
    const { data: balA } = await consultaA
      .from("lot_balances_v")
      .select("*")
      .eq("lot_id", lotAId)
      .single();
    expect(balA!.en_evaluacion).toBe(20);
    expect(balA!.liberada_disponible).toBe(15);
    expect(balA!.descartada).toBe(10);
    expect(balA!.entregada).toBe(55);
    expect(balA!.is_reconciled).toBe(true);
    expect(delivery1Id).toBeTruthy();
  });

  it("5. Blocks excess delivery, excess release, and idempotent duplicate delivery click", async () => {
    // Lot A has 15 liberada_disponible; attempting 16 must fail
    const { error: excessDelErr } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-EXCESS-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: "COMP-EXCESS",
      p_items: [{ lot_id: lotAId, quantity: 16 }],
      p_idempotency_key: `del-excess-${runId}`,
    });
    expect(excessDelErr?.message).toContain("INSUFFICIENT_RELEASED_BALANCE");

    // Lot A has 20 en_evaluacion; attempting release of 21 must fail
    const { error: excessRelErr } = await calidadA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "liberacion",
      p_quantity: 21,
      p_idempotency_key: `rel-excess-${runId}`,
    });
    expect(excessRelErr?.message).toContain("INSUFFICIENT_EVALUATION_BALANCE");

    // Duplicate click replay with same idempotency_key as Delivery 1 does NOT deduct stock again
    const { data: replay, error: replayErr } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-E2E-1-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: `COMP-E2E-1-${runId}`,
      p_items: [{ lot_id: lotAId, quantity: 30 }],
      p_idempotency_key: `del-1-${runId}`,
    });
    expect(replayErr).toBeNull();
    expect(replay.idempotent_replay).toBe(true);
    expect(replay.id).toBe(delivery1Id);

    const { data: balAfterReplay } = await consultaA
      .from("lot_balances_v")
      .select("liberada_disponible, entregada")
      .eq("lot_id", lotAId)
      .single();
    expect(balAfterReplay!.liberada_disponible).toBe(15);
    expect(balAfterReplay!.entregada).toBe(55);
  });

  it("6. Concurrency: two simultaneous deliveries competing for the last 10 released seedlings", async () => {
    // Lot B currently has 10 liberada_disponible (30 released - 20 delivered in E-E2E-2)
    const [r1, r2] = await Promise.all([
      operadorA.rpc("rpc_create_delivery", {
        p_code: `E-CONC-1-${runId}`,
        p_producer_id: producer1Id,
        p_receipt_reference: `COMP-C1-${runId}`,
        p_items: [{ lot_id: lotBId, quantity: 10 }],
        p_idempotency_key: `conc-1-${runId}`,
      }),
      operadorA.rpc("rpc_create_delivery", {
        p_code: `E-CONC-2-${runId}`,
        p_producer_id: producer2Id,
        p_receipt_reference: `COMP-C2-${runId}`,
        p_items: [{ lot_id: lotBId, quantity: 10 }],
        p_idempotency_key: `conc-2-${runId}`,
      }),
    ]);

    const successes = [r1, r2].filter((r) => !r.error);
    const failures = [r1, r2].filter((r) => Boolean(r.error));

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0].error!.message).toContain("INSUFFICIENT_RELEASED_BALANCE");

    const { data: balB } = await consultaA
      .from("lot_balances_v")
      .select("en_evaluacion, liberada_disponible, descartada, entregada, is_reconciled")
      .eq("lot_id", lotBId)
      .single();
    expect(balB!.liberada_disponible).toBe(0);
    expect(balB!.entregada).toBe(30);
    expect(balB!.is_reconciled).toBe(true);
  });

  it("7. RBAC: blocks unauthorized profiles across RPCs and direct table writes", async () => {
    // Operador cannot release lot
    const { error: opRelErr } = await operadorA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "liberacion",
      p_quantity: 1,
      p_idempotency_key: `unauth-op-rel-${runId}`,
    });
    expect(opRelErr?.message).toContain("FORBIDDEN_ROLE");

    // Calidad cannot register delivery
    const { error: calDelErr } = await calidadA.rpc("rpc_create_delivery", {
      p_code: `E-UNAUTH-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: "COMP-UNAUTH",
      p_items: [{ lot_id: lotAId, quantity: 1 }],
      p_idempotency_key: `unauth-cal-del-${runId}`,
    });
    expect(calDelErr?.message).toContain("FORBIDDEN_ROLE");

    // Consulta cannot record events or create lots
    const { error: consEvErr } = await consultaA.rpc("rpc_record_trace_event", {
      p_category: "inspeccion",
      p_event_type: "Intento consulta",
      p_target_type: "mother_plant",
      p_target_id: motherId,
    });
    expect(consEvErr?.message).toContain("FORBIDDEN_ROLE");

    const { error: consLotErr } = await consultaA.rpc("rpc_create_seedling_lot", {
      p_code: `L-UNAUTH-${runId}`,
      p_mother_plant_id: motherId,
      p_sector_id: sectorA2Id,
      p_initial_quantity: 10,
    });
    expect(consLotErr?.message).toContain("FORBIDDEN_ROLE");

    // Direct raw insert into lot_movements is denied by Postgres privileges/RLS
    const { error: rawInsertErr } = await operadorA.from("lot_movements").insert({
      organization_id: orgAId,
      lot_id: lotAId,
      movement_type: "liberacion",
      quantity: 5,
      delta_en_evaluacion: -5,
      delta_liberada_disponible: 5,
      occurred_at: new Date().toISOString(),
      created_by: "00000000-0000-0000-0000-000000000000",
    });
    expect(rawInsertErr).not.toBeNull();
  });

  it("8. Multi-tenant RLS isolation: Organization B cannot read or mutate Organization A records", async () => {
    const { data: crossMothers } = await adminB
      .from("mother_plants")
      .select("id")
      .eq("id", motherId);
    expect(crossMothers).toHaveLength(0);

    const { data: crossLots } = await adminB
      .from("lot_balances_v")
      .select("lot_id")
      .eq("lot_id", lotAId);
    expect(crossLots).toHaveLength(0);

    const { data: crossDeliveries } = await adminB
      .from("deliveries")
      .select("id")
      .eq("id", delivery1Id);
    expect(crossDeliveries).toHaveLength(0);

    // Org B admin attempting to release Org A lot via RPC must fail with NOT_FOUND
    const { error: crossRpcErr } = await adminB.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "liberacion",
      p_quantity: 1,
      p_idempotency_key: `cross-org-${runId}`,
    });
    expect(crossRpcErr?.message).toContain("NOT_FOUND");
  });

  it("9. Immutability & explicit reversal (estorno): blocks DELETE/UPDATE and prevents double reversal", async () => {
    // Even superuser SQL DELETE/UPDATE on lot_movements is blocked by immutability trigger!
    await expect(
      pg.query("DELETE FROM public.lot_movements WHERE id = $1", [releaseMovementId])
    ).rejects.toThrow(/IMMUTABLE_RECORD/);

    await expect(
      pg.query("UPDATE public.lot_movements SET quantity = 999 WHERE id = $1", [releaseMovementId])
    ).rejects.toThrow(/IMMUTABLE_RECORD/);

    // Reversing a release of 70 when only 15 liberada_disponible remains must be blocked (would go negative!)
    const { error: negRevErr } = await calidadA.rpc("rpc_reverse_lot_movement", {
      p_movement_id: releaseMovementId,
      p_reason: "Intento que dejaría saldo negativo",
      p_idempotency_key: `rev-neg-${runId}`,
    });
    expect(negRevErr?.message).toContain("NEGATIVE_BALANCE_FORBIDDEN");

    // Record a fresh 5-unit release on Lot A, then cleanly reverse it
    const { data: smallRel, error: srErr } = await calidadA.rpc("rpc_record_lot_movement", {
      p_lot_id: lotAId,
      p_movement_type: "liberacion",
      p_quantity: 5,
      p_reason: "Liberación para prueba de estorno",
      p_idempotency_key: `rel-small-${runId}`,
    });
    expect(srErr).toBeNull();

    const { data: revOk, error: revOkErr } = await calidadA.rpc("rpc_reverse_lot_movement", {
      p_movement_id: smallRel.movement_id,
      p_reason: "Corrección por error de conteo en mesa",
      p_idempotency_key: `rev-small-${runId}`,
    });
    expect(revOkErr).toBeNull();
    expect(revOk.balances.en_evaluacion).toBe(20);
    expect(revOk.balances.liberada_disponible).toBe(15);

    // Attempting to reverse the same movement a second time with a new key must fail
    const { error: doubleRevErr } = await calidadA.rpc("rpc_reverse_lot_movement", {
      p_movement_id: smallRel.movement_id,
      p_reason: "Segundo intento no permitido",
      p_idempotency_key: `rev-small-2-${runId}`,
    });
    expect(doubleRevErr?.message).toContain("ALREADY_REVERSED");
  });

  it("10. Lot retention control: retained lot cannot be dispatched even with liberada_disponible > 0", async () => {
    // Operador cannot retain a lot
    const { error: opRetErr } = await operadorA.rpc("rpc_set_lot_retention", {
      p_lot_id: lotAId,
      p_retain: true,
      p_reason: "Intento no autorizado",
    });
    expect(opRetErr?.message).toContain("FORBIDDEN_ROLE");

    // Reason is mandatory
    const { error: noReasonErr } = await calidadA.rpc("rpc_set_lot_retention", {
      p_lot_id: lotAId,
      p_retain: true,
      p_reason: "   ",
    });
    expect(noReasonErr?.message).toContain("REASON_REQUIRED");

    // Calidad retains Lot A (which still has 15 liberada_disponible)
    const { data: retData, error: retErr } = await calidadA.rpc("rpc_set_lot_retention", {
      p_lot_id: lotAId,
      p_retain: true,
      p_reason: "Sospecha fitosanitaria preventiva E2E",
    });
    expect(retErr).toBeNull();
    expect(retData.is_retained).toBe(true);

    // Immutable retention audit event cannot be deleted
    await expect(
      pg.query("DELETE FROM public.lot_retention_events WHERE id = $1", [retData.event_id])
    ).rejects.toThrow(/IMMUTABLE_RECORD/);

    // Dispatching from retained Lot A MUST be blocked even though 15 are released!
    const { error: blockedDelErr } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-RET-BLK-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: `COMP-RET-BLK-${runId}`,
      p_items: [{ lot_id: lotAId, quantity: 5 }],
      p_idempotency_key: `del-ret-blk-${runId}`,
    });
    expect(blockedDelErr?.message).toContain("LOT_RETAINED");

    // Calidad lifts retention with explicit reason
    const { data: liftData, error: liftErr } = await calidadA.rpc("rpc_set_lot_retention", {
      p_lot_id: lotAId,
      p_retain: false,
      p_reason: "Inspección de laboratorio negativa E2E",
    });
    expect(liftErr).toBeNull();
    expect(liftData.is_retained).toBe(false);
  });

  it("11. Dispatched vs Received: supports partial receipt with mandatory discrepancy reason", async () => {
    // Dispatch 5 from Lot A (now unretained)
    const { data: dispDel, error: dispErr } = await operadorA.rpc("rpc_create_delivery", {
      p_code: `E-REC-${runId}`,
      p_producer_id: producer1Id,
      p_receipt_reference: `COMP-REC-${runId}`,
      p_items: [{ lot_id: lotAId, quantity: 5 }],
      p_idempotency_key: `del-rec-${runId}`,
    });
    expect(dispErr).toBeNull();
    expect(dispDel.receipt_status).toBe("pendiente_recepcion");
    const deliveryItemId = dispDel.items[0].delivery_item_id as string;

    // Consulta cannot confirm reception
    const { error: consRecErr } = await consultaA.rpc("rpc_confirm_delivery_receipt", {
      p_delivery_id: dispDel.id,
      p_items: [{ delivery_item_id: deliveryItemId, received_quantity: 5 }],
    });
    expect(consRecErr?.message).toContain("FORBIDDEN_ROLE");

    // Receiving more than dispatched is rejected
    const { error: overRecErr } = await operadorA.rpc("rpc_confirm_delivery_receipt", {
      p_delivery_id: dispDel.id,
      p_items: [{ delivery_item_id: deliveryItemId, received_quantity: 6 }],
    });
    expect(overRecErr?.message).toContain("RECEIVED_EXCEEDS_DISPATCHED");

    // Partial receipt WITHOUT discrepancy reason is rejected
    const { error: noReasonRecErr } = await operadorA.rpc("rpc_confirm_delivery_receipt", {
      p_delivery_id: dispDel.id,
      p_items: [{ delivery_item_id: deliveryItemId, received_quantity: 3, discrepancy_reason: "" }],
    });
    expect(noReasonRecErr?.message).toContain("DISCREPANCY_REASON_REQUIRED");

    // Partial receipt WITH explicit discrepancy reason succeeds (3 received of 5 dispatched -> 2 discrepancy)
    const { data: recOk, error: recOkErr } = await operadorA.rpc("rpc_confirm_delivery_receipt", {
      p_delivery_id: dispDel.id,
      p_items: [
        {
          delivery_item_id: deliveryItemId,
          received_quantity: 3,
          discrepancy_reason: "2 plantines dañados en traslado E2E",
        },
      ],
      p_idempotency_key: `rec-ok-${runId}`,
    });
    expect(recOkErr).toBeNull();
    expect(recOk.receipt_status).toBe("recibida_parcial");
    expect(recOk.items[0].dispatched_quantity).toBe(5);
    expect(recOk.items[0].received_quantity).toBe(3);
    expect(recOk.items[0].discrepancy_quantity).toBe(2);

    // Second reception on the same item is blocked
    const { error: dupRecErr } = await operadorA.rpc("rpc_confirm_delivery_receipt", {
      p_delivery_id: dispDel.id,
      p_items: [{ delivery_item_id: deliveryItemId, received_quantity: 5 }],
      p_idempotency_key: `rec-dup-${runId}`,
    });
    expect(dupRecErr?.message).toContain("ALREADY_RECEIVED");

    // Lot view reflects distinct dispatched (entregada=60) vs received (3) vs discrepancy (2)
    const { data: lotView } = await consultaA
      .from("lot_balances_v")
      .select("entregada, recibido_total, pendiente_recepcion_total, divergencia_total, is_reconciled")
      .eq("lot_id", lotAId)
      .single();
    expect(lotView!.entregada).toBe(60);
    expect(lotView!.recibido_total).toBe(3);
    expect(lotView!.divergencia_total).toBe(2);
    expect(lotView!.pendiente_recepcion_total).toBe(55);
    expect(lotView!.is_reconciled).toBe(true);

    // Receipt audit table is immutable
    const { data: recEvs } = await consultaA
      .from("delivery_receipt_events")
      .select("id")
      .eq("delivery_item_id", deliveryItemId);
    expect(recEvs).toHaveLength(1);
    await expect(
      pg.query("DELETE FROM public.delivery_receipt_events WHERE id = $1", [recEvs![0].id])
    ).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
});
