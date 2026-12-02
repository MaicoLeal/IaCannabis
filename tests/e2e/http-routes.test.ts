import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

// HTTP E2E runs strictly against the separate meeting/test DB (.env.reunion.local)
const loadedEnv = dotenv.config({ path: ".env.reunion.local", override: true });
dotenv.config();

const PORT = 3006;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SENSOR_TOKEN = process.env.SENSOR_INGEST_SHARED_TOKEN!;

async function waitForServer(url: string, timeoutMs = 25000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Next.js server did not become ready at ${url} within ${timeoutMs}ms`);
}

async function getBearerToken(email: string, password: string): Promise<string> {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Auth failed: ${error?.message}`);
  return data.session.access_token;
}

describe("HTTP E2E: Middleware, QR Auth, RBAC 403, Retention, Partial Receipt, CSV, Cameras & Sensor Ingest", () => {
  let serverProc: ChildProcess | null = null;
  let adminToken = "";
  let operadorToken = "";
  let calidadToken = "";
  let orgBToken = "";

  beforeAll(async () => {
    const isWin = process.platform === "win32";
    serverProc = spawn(
      isWin ? "npx.cmd" : "npx",
      ["next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
      {
        cwd: process.cwd(),
        stdio: "ignore",
        shell: isWin,
        env: {
          ...process.env,
          ...(loadedEnv.parsed ?? {}),
          SUPABASE_URL: SUPABASE_URL,
          SUPABASE_ANON_KEY: ANON_KEY,
        },
      }
    );
    await waitForServer(BASE_URL);
    adminToken = await getBearerToken("admin@agronorte-demo.local", "DemoAgronorte2026!");
    operadorToken = await getBearerToken("operador@agronorte-demo.local", "DemoAgronorte2026!");
    calidadToken = await getBearerToken("calidad@agronorte-demo.local", "DemoAgronorte2026!");
    orgBToken = await getBearerToken("admin@sur-demo.local", "DemoSur2026!");
  });

  afterAll(() => {
    if (serverProc && serverProc.pid) {
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(serverProc.pid), "/f", "/t"], { stdio: "ignore" });
      } else {
        serverProc.kill("SIGTERM");
      }
    }
  });

  it("blocks unauthenticated QR scan (/q/M-DEMO-001) and login page exposes NO passwords", async () => {
    const res = await fetch(`${BASE_URL}/q/M-DEMO-001`, { redirect: "manual" });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?next=%2Fq%2FM-DEMO-001");

    const loginRes = await fetch(`${BASE_URL}/login`);
    expect(loginRes.status).toBe(200);
    const loginHtml = await loginRes.text();
    expect(loginHtml).not.toContain("DemoAgronorte2026!");
    expect(loginHtml).not.toContain("DemoSur2026!");

    const apiRes = await fetch(`${BASE_URL}/api/trace?code=M-DEMO-001`);
    expect(apiRes.status).toBe(401);
  });

  it("resolves bidirectional trace via /api/trace and isolates across organizations", async () => {
    const delRes = await fetch(`${BASE_URL}/api/trace?code=E-DEMO-001`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as {
      entity_type: string;
      items: Array<{ seedling_lots: { code: string; mother_plants: { code: string; genetics: { code: string } } } }>;
    };
    expect(delJson.entity_type).toBe("delivery");
    expect(delJson.items[0].seedling_lots.code).toBe("L-DEMO-001");
    expect(delJson.items[0].seedling_lots.mother_plants.code).toBe("M-DEMO-001");
    expect(delJson.items[0].seedling_lots.mother_plants.genetics.code).toBe("GEN-DEMO-01");

    const crossRes = await fetch(`${BASE_URL}/api/trace?code=E-DEMO-001`, {
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    expect(crossRes.status).toBe(404);
  });

  it("enforces HTTP 403 for Operador release, HTTP 409 for retained lot dispatch, and HTTP 400/201 for partial receipt", async () => {
    const runTag = Date.now().toString().slice(-5);

    // Fetch L-DEMO-001 id and PROD-DEMO-01 id
    const lotsRes = await fetch(`${BASE_URL}/api/lots`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const lotsJson = (await lotsRes.json()) as {
      lots: Array<{ lot_id: string; lot_code: string }>;
    };
    const lot1 = lotsJson.lots.find((l) => l.lot_code === "L-DEMO-001")!;

    const catRes = await fetch(`${BASE_URL}/api/catalogs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const catJson = (await catRes.json()) as {
      producers: Array<{ id: string; code: string }>;
    };
    const prod1 = catJson.producers.find((p) => p.code === "PROD-DEMO-01")!;

    // 1. Operador attempting HTTP POST release gets 403 Forbidden
    const unauthRelease = await fetch(`${BASE_URL}/api/lots/${lot1.lot_id}/movements`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${operadorToken}`,
      },
      body: JSON.stringify({
        movement_type: "liberacion",
        quantity: 1,
        idempotency_key: `http-unauth-${runTag}`,
      }),
    });
    expect(unauthRelease.status).toBe(403);

    // 2. Calidad retains L-DEMO-001 -> dispatch returns 409 Conflict
    const retRes = await fetch(`${BASE_URL}/api/lots/${lot1.lot_id}/retention`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${calidadToken}`,
      },
      body: JSON.stringify({
        retain: true,
        reason: "Retención HTTP E2E",
      }),
    });
    expect(retRes.status).toBe(201);

    const blockedDisp = await fetch(`${BASE_URL}/api/deliveries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${operadorToken}`,
      },
      body: JSON.stringify({
        code: `E-HRET-${runTag}`,
        producer_id: prod1.id,
        receipt_reference: `REM-HRET-${runTag}`,
        idempotency_key: `hret-blk-${runTag}`,
        items: [{ lot_id: lot1.lot_id, quantity: 4 }],
      }),
    });
    expect(blockedDisp.status).toBe(409);

    // 3. Calidad lifts retention -> dispatch succeeds (201)
    const liftRes = await fetch(`${BASE_URL}/api/lots/${lot1.lot_id}/retention`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${calidadToken}`,
      },
      body: JSON.stringify({
        retain: false,
        reason: "Liberación de retención HTTP E2E",
      }),
    });
    expect(liftRes.status).toBe(201);

    const okDisp = await fetch(`${BASE_URL}/api/deliveries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${operadorToken}`,
      },
      body: JSON.stringify({
        code: `E-HREC-${runTag}`,
        producer_id: prod1.id,
        receipt_reference: `REM-HREC-${runTag}`,
        idempotency_key: `hrec-ok-${runTag}`,
        items: [{ lot_id: lot1.lot_id, quantity: 4 }],
      }),
    });
    expect(okDisp.status).toBe(201);
    const okDispJson = (await okDisp.json()) as {
      data: { id: string; items: Array<{ delivery_item_id: string }> };
    };
    const delId = okDispJson.data.id;
    const itemId = okDispJson.data.items[0].delivery_item_id;

    // 4. Partial receipt without reason returns 400; with reason returns 201
    const badRec = await fetch(`${BASE_URL}/api/deliveries/${delId}/receipt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${operadorToken}`,
      },
      body: JSON.stringify({
        items: [{ delivery_item_id: itemId, received_quantity: 2, discrepancy_reason: "" }],
      }),
    });
    expect(badRec.status).toBe(400);

    const goodRec = await fetch(`${BASE_URL}/api/deliveries/${delId}/receipt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${operadorToken}`,
      },
      body: JSON.stringify({
        idempotency_key: `hrec-confirm-${runTag}`,
        items: [
          {
            delivery_item_id: itemId,
            received_quantity: 2,
            discrepancy_reason: "Faltante de 2 plantines en recepción HTTP E2E",
          },
        ],
      }),
    });
    expect(goodRec.status).toBe(201);
    const goodRecJson = (await goodRec.json()) as { data: { receipt_status: string } };
    expect(goodRecJson.data.receipt_status).toBe("recibida_parcial");
  });

  it("exports filtered CSV extract and generates authenticated SVG QR label", async () => {
    const csvRes = await fetch(`${BASE_URL}/api/export/csv?lot=L-DEMO-001`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("Fecha/Hora Evento (Asunción)");
    expect(csvText).toContain("L-DEMO-001");
    expect(csvText).toContain("M-DEMO-001");

    const qrRes = await fetch(`${BASE_URL}/api/qr?code=MP-M-DEMO-001`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers.get("content-type")).toContain("image/svg+xml");
    const svg = await qrRes.text();
    expect(svg).toContain("<svg");
  });

  it("deduplicates external sensor ingestion and hides camera IP/stream/credentials", async () => {
    const extId = `http-dedup-${Date.now()}`;
    const payload = {
      organization_code: "AGRONORTE-DEMO",
      device_code: "SENS-SIM-01",
      value: 25.9,
      measured_at: new Date().toISOString(),
      source: "automatico",
      is_simulated: true,
      external_event_id: extId,
    };

    const first = await fetch(`${BASE_URL}/api/sensors/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-sensor-token": SENSOR_TOKEN,
      },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);
    const firstJson = (await first.json()) as { deduplicated: boolean };
    expect(firstJson.deduplicated).toBe(false);

    const second = await fetch(`${BASE_URL}/api/sensors/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-sensor-token": SENSOR_TOKEN,
      },
      body: JSON.stringify(payload),
    });
    expect(second.status).toBe(200);
    const secondJson = (await second.json()) as { deduplicated: boolean };
    expect(secondJson.deduplicated).toBe(true);

    const camRes = await fetch(`${BASE_URL}/api/cameras`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(camRes.status).toBe(200);
    const camText = await camRes.text();
    expect(camText).toContain("CAM-DEMO-01");
    expect(camText).not.toMatch(/rtsp:\/\/|stream_url|password|ip_address/i);
  });
});
