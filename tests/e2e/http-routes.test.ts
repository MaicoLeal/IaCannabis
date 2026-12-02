import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });
dotenv.config();

const PORT = 3006;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SENSOR_TOKEN = process.env.SENSOR_INGEST_SHARED_TOKEN!;

async function waitForServer(url: string, timeoutMs = 20000): Promise<void> {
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

describe("HTTP E2E: Next.js Middleware, QR Auth Gate, Bidirectional Trace, CSV, Cameras & Sensor Ingest", () => {
  let serverProc: ChildProcess | null = null;
  let adminToken = "";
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
      }
    );
    await waitForServer(BASE_URL);
    adminToken = await getBearerToken("admin@agronorte-demo.local", "DemoAgronorte2026!");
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

  it("blocks unauthenticated QR scan (/q/M-DEMO-001) and redirects to /login", async () => {
    const res = await fetch(`${BASE_URL}/q/M-DEMO-001`, { redirect: "manual" });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?next=%2Fq%2FM-DEMO-001");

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

    // Org B cannot look up Org A's delivery or mother plant via /api/trace
    const crossRes = await fetch(`${BASE_URL}/api/trace?code=E-DEMO-001`, {
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    expect(crossRes.status).toBe(404);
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

    // Cameras catalog must not contain IP or RTSP fields
    const camRes = await fetch(`${BASE_URL}/api/cameras`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(camRes.status).toBe(200);
    const camText = await camRes.text();
    expect(camText).toContain("CAM-DEMO-01");
    expect(camText).not.toMatch(/rtsp:\/\/|stream_url|password|ip_address/i);
  });
});
