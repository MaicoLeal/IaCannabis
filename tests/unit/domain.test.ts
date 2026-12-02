import { describe, expect, it } from "vitest";
import {
  computeLotBalances,
  evaluateOperationalLimit,
  validateQualityTransition,
} from "@/domain/balances";
import { asuncionInputToUtcIso, formatAsuncionDateTime, utcToAsuncionInputValue } from "@/domain/time";
import { buildQrPayloadUrl, normalizeTraceCode } from "@/domain/qr";
import { toCsv } from "@/domain/csv";
import {
  enqueueDraft,
  isOnlineOnlyKind,
  loadUserDrafts,
  syncPendingDrafts,
  type DraftStorageAdapter,
} from "@/domain/offline-drafts";
import { evaluateSensorFreshness } from "@/lib/adapters/sensor-adapter";
import { getCameraViewerAdapter } from "@/lib/adapters/camera-adapter";
import type { LotMovementLike, OperationalLimit } from "@/domain/types";

function createMemoryStorage(): DraftStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
}

describe("Domain: Balances & Reconciliation", () => {
  it("reconciles event-sourced movements across all four quantitative states", () => {
    const movements: LotMovementLike[] = [
      {
        movement_type: "entrada",
        quantity: 200,
        delta_en_evaluacion: 200,
        delta_liberada_disponible: 0,
        delta_descartada: 0,
        delta_entregada: 0,
      },
      {
        movement_type: "liberacion",
        quantity: 120,
        delta_en_evaluacion: -120,
        delta_liberada_disponible: 120,
        delta_descartada: 0,
        delta_entregada: 0,
      },
      {
        movement_type: "descarte_evaluacion",
        quantity: 20,
        delta_en_evaluacion: -20,
        delta_liberada_disponible: 0,
        delta_descartada: 20,
        delta_entregada: 0,
      },
      {
        movement_type: "entrega",
        quantity: 50,
        delta_en_evaluacion: 0,
        delta_liberada_disponible: -50,
        delta_descartada: 0,
        delta_entregada: 50,
      },
    ];

    const res = computeLotBalances(200, movements);
    expect(res.balances).toEqual({
      en_evaluacion: 60,
      liberada_disponible: 70,
      descartada: 20,
      entregada: 50,
    });
    expect(res.totalReconciliado).toBe(200);
    expect(res.isReconciled).toBe(true);
    expect(res.hasNegativeBalance).toBe(false);
  });

  it("blocks excess release, excess discard, and missing discard reason", () => {
    const current = {
      en_evaluacion: 10,
      liberada_disponible: 5,
      descartada: 0,
      entregada: 0,
    };

    expect(validateQualityTransition(current, "liberacion", 11).ok).toBe(false);
    expect(validateQualityTransition(current, "descarte_evaluacion", 5, "").ok).toBe(false);
    expect(validateQualityTransition(current, "descarte_liberado", 6, "Daño").ok).toBe(false);
    expect(validateQualityTransition(current, "liberacion", 10).ok).toBe(true);
  });

  it('shows "Sin límite configurado" when no limit exists and never replaces real count', () => {
    const unconfigured = evaluateOperationalLimit(180, [], { motherPlantId: "mp-1" });
    expect(unconfigured.configured).toBe(false);
    expect(unconfigured.displayText).toBe("Sin límite configurado");
    expect(unconfigured.actualTotal).toBe(180);

    const limits: OperationalLimit[] = [
      {
        id: "lim-1",
        scope_type: "mother_plant",
        genetic_id: null,
        mother_plant_id: "mp-1",
        limit_value: 150,
        limit_unit: "plantines",
        valid_from: "2026-01-01",
        valid_to: "2026-12-31",
        source_reference: "REF-DEMO",
        active: true,
      },
    ];

    const evaluated = evaluateOperationalLimit(180, limits, {
      motherPlantId: "mp-1",
      referenceDateIso: "2026-06-15T12:00:00Z",
    });
    expect(evaluated.configured).toBe(true);
    expect(evaluated.exceedsReference).toBe(true);
    // Real count is preserved untouched
    expect(evaluated.actualTotal).toBe(180);
  });
});

describe("Domain: Timezone America/Asuncion, QR without PII, and CSV safety", () => {
  it("converts America/Asuncion wall-clock input to UTC ISO and formats back", () => {
    const utcIso = asuncionInputToUtcIso("2026-12-02T10:30");
    expect(utcIso.endsWith("Z")).toBe(true);
    const roundTrip = utcToAsuncionInputValue(utcIso);
    expect(roundTrip).toBe("2026-12-02T10:30");
    const formatted = formatAsuncionDateTime(utcIso);
    expect(formatted).toContain("10:30");
    expect(formatted).toContain("(PY)");
  });

  it("generates opaque QR lookup URLs without personal data", () => {
    const url = buildQrPayloadUrl("http://127.0.0.1:3005/", "mp-m-demo-001");
    expect(url).toBe("http://127.0.0.1:3005/q/MP-M-DEMO-001");
    expect(normalizeTraceCode(url)).toBe("MP-M-DEMO-001");
  });

  it("escapes CSV quotes and neutralizes formula injection", () => {
    const csv = toCsv(["Col1", "Col2"], [["=SUM(A1:A2)", 'Texto "con comillas", coma']]);
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain('"Texto ""con comillas"", coma"');
  });
});

describe("Domain: Offline Draft Recovery & Online-Only Guard", () => {
  it("preserves operator draft on network failure and syncs upon reconnect with idempotency", async () => {
    const storage = createMemoryStorage();
    const userId = "operator-user-1";

    // Simulate failed connection when recording an activity
    const draft = enqueueDraft(storage, {
      userId,
      idempotencyKey: "idem-ev-001",
      kind: "trace_event",
      endpoint: "/api/events",
      payload: { event_type: "Riego", idempotency_key: "idem-ev-001" },
      summary: "[manejo] Riego (sector)",
      lastError: "Sin conexión",
    });
    expect(draft.status).toBe("pendiente_sincronizar");
    expect(draft.onlineOnly).toBe(false);

    // First sync attempt fails due to continued outage -> draft remains preserved
    const failedSync = await syncPendingDrafts(storage, userId, async () => {
      throw new Error("Network unreachable");
    });
    expect(failedSync.syncedIds).toHaveLength(0);
    expect(loadUserDrafts(storage, userId)[0]?.status).toBe("pendiente_sincronizar");

    // Connection returns -> sync succeeds and transitions to guardado_servidor
    const okSync = await syncPendingDrafts(storage, userId, async (d) => {
      expect(d.idempotencyKey).toBe("idem-ev-001");
      return { ok: true, status: 201 };
    });
    expect(okSync.syncedIds).toEqual(["idem-ev-001"]);
    expect(loadUserDrafts(storage, userId)[0]?.status).toBe("guardado_servidor");
  });

  it("never auto-confirms release, delivery, or reversal drafts without explicit online confirmation", async () => {
    const storage = createMemoryStorage();
    const userId = "calidad-user-1";

    expect(isOnlineOnlyKind("quality_movement")).toBe(true);
    expect(isOnlineOnlyKind("delivery")).toBe(true);
    expect(isOnlineOnlyKind("reversal")).toBe(true);
    expect(isOnlineOnlyKind("trace_event")).toBe(false);

    enqueueDraft(storage, {
      userId,
      idempotencyKey: "idem-del-001",
      kind: "delivery",
      endpoint: "/api/deliveries",
      payload: { code: "E-OFFLINE-1", idempotency_key: "idem-del-001" },
      summary: "Entrega E-OFFLINE-1",
    });

    let senderCalled = false;
    const autoSync = await syncPendingDrafts(
      storage,
      userId,
      async () => {
        senderCalled = true;
        return { ok: true, status: 201 };
      },
      { includeOnlineOnly: false }
    );
    expect(senderCalled).toBe(false);
    expect(autoSync.skippedOnlineOnlyIds).toEqual(["idem-del-001"]);
    expect(loadUserDrafts(storage, userId)[0]?.status).toBe("pendiente_sincronizar");

    // Explicit online confirmation sends and marks guardado_servidor
    const manualOnline = await syncPendingDrafts(
      storage,
      userId,
      async () => ({ ok: true, status: 201 }),
      { includeOnlineOnly: true, onlyDraftId: "idem-del-001" }
    );
    expect(manualOnline.syncedIds).toEqual(["idem-del-001"]);
    expect(loadUserDrafts(storage, userId)[0]?.status).toBe("guardado_servidor");
  });
});

describe("Adapters: Sensors Freshness & Camera Privacy", () => {
  it("flags stale sensor readings accurately", () => {
    const now = Date.parse("2026-12-02T15:00:00Z");
    const fresh = evaluateSensorFreshness(
      { last_seen_at: "2026-12-02T14:40:00Z", stale_after_minutes: 60 },
      now
    );
    expect(fresh.is_stale).toBe(false);

    const stale = evaluateSensorFreshness(
      { last_seen_at: "2026-12-02T12:00:00Z", stale_after_minutes: 60 },
      now
    );
    expect(stale.is_stale).toBe(true);
  });

  it("keeps camera viewer disabled in MVP without leaking IP or stream URLs", () => {
    const adapter = getCameraViewerAdapter();
    const auth = adapter.authorizeView(
      {
        id: "cam-1",
        code: "CAM-DEMO-01",
        name: "Cámara Demo",
        sector_id: "sec-1",
        status: "inactiva",
        last_checked_at: null,
        adapter_type: "disabled_mvp",
        notes: null,
      },
      "admin"
    );
    expect(auth.available).toBe(false);
    expect(auth.mode).toBe("disabled_mvp");
    expect(auth.message).not.toMatch(/rtsp:\/\/|http:\/\/\d+\./i);
  });
});
