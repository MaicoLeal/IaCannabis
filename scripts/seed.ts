import dotenv from "dotenv";
import { Client } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const envFile = process.env.ENV_FILE || ".env.reunion.local";
dotenv.config({ path: envFile, override: true });
dotenv.config();

const allowDemoSeed =
  process.env.ALLOW_DEMO_SEED === "true" || process.argv.includes("--demo");
if (!allowDemoSeed) {
  console.error(
    "[seed] BLOQUEADO: Este script carga datos ficticios solo para la base SEPARADA de reunión/pruebas. Use 'npm run reunion:seed' (o ALLOW_DEMO_SEED=true)."
  );
  process.exit(1);
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DATABASE_URL = process.env.DATABASE_URL;

if (DATABASE_URL?.includes(":54322/") && !process.argv.includes("--force-operational")) {
  console.error(
    "[seed] BLOQUEADO: DATABASE_URL apunta a la base operacional (puerto 54322). Mantenga la base operacional sin datos ficticios y use la base separada de reunión (puerto 54332 / .env.reunion.local)."
  );
  process.exit(1);
}

interface DemoUserSpec {
  email: string;
  password: string;
  fullName: string;
  role: "admin" | "operador" | "calidad" | "consulta";
  orgCode: string;
}

const DEMO_USERS: DemoUserSpec[] = [
  {
    email: "admin@agronorte-demo.local",
    password: "DemoAgronorte2026!",
    fullName: "Rosa Benítez (Demo Admin)",
    role: "admin",
    orgCode: "AGRONORTE-DEMO",
  },
  {
    email: "operador@agronorte-demo.local",
    password: "DemoAgronorte2026!",
    fullName: "Carlos Villalba (Demo Operador)",
    role: "operador",
    orgCode: "AGRONORTE-DEMO",
  },
  {
    email: "calidad@agronorte-demo.local",
    password: "DemoAgronorte2026!",
    fullName: "Miriam Galeano (Demo Calidad)",
    role: "calidad",
    orgCode: "AGRONORTE-DEMO",
  },
  {
    email: "consulta@agronorte-demo.local",
    password: "DemoAgronorte2026!",
    fullName: "Jorge Ayala (Demo Consulta)",
    role: "consulta",
    orgCode: "AGRONORTE-DEMO",
  },
  {
    email: "admin@sur-demo.local",
    password: "DemoSur2026!",
    fullName: "Elena Fretes (Demo Org B)",
    role: "admin",
    orgCode: "SUR-DEMO",
  },
];

async function ensureAuthUser(
  supabaseAdmin: SupabaseClient,
  spec: DemoUserSpec
): Promise<string> {
  const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });
  if (listErr) {
    throw new Error(`Failed listing auth users: ${listErr.message}`);
  }
  const existing = listed.users.find((u) => u.email?.toLowerCase() === spec.email.toLowerCase());
  if (existing) {
    return existing.id;
  }

  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: spec.email,
    password: spec.password,
    email_confirm: true,
    user_metadata: { full_name: spec.fullName },
  });
  if (createErr || !created.user) {
    throw new Error(`Failed creating auth user ${spec.email}: ${createErr?.message}`);
  }
  return created.user.id;
}

async function seed() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !DATABASE_URL) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or DATABASE_URL");
  }

  const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();

  try {
    // 1. Organizations (fictional demo tenants)
    const orgA = (
      await pg.query(
        `INSERT INTO public.organizations (code, name, timezone)
         VALUES ('AGRONORTE-DEMO', 'Cooperativa Agronorte (Demo Local)', 'America/Asuncion')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`
      )
    ).rows[0].id as string;

    const orgB = (
      await pg.query(
        `INSERT INTO public.organizations (code, name, timezone)
         VALUES ('SUR-DEMO', 'Cooperativa Demo Sur (Aislamiento)', 'America/Asuncion')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`
      )
    ).rows[0].id as string;

    const orgMap: Record<string, string> = {
      "AGRONORTE-DEMO": orgA,
      "SUR-DEMO": orgB,
    };

    // 2. Auth users & profiles
    const userIds: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const uid = await ensureAuthUser(supabaseAdmin, u);
      userIds[u.email] = uid;
      await pg.query(
        `INSERT INTO public.profiles (id, organization_id, full_name, email, role, active)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (id) DO UPDATE
           SET organization_id = EXCLUDED.organization_id,
               full_name = EXCLUDED.full_name,
               role = EXCLUDED.role,
               active = true`,
        [uid, orgMap[u.orgCode], u.fullName, u.email, u.role]
      );
    }

    const adminA = userIds["admin@agronorte-demo.local"];
    const opA = userIds["operador@agronorte-demo.local"];
    const calA = userIds["calidad@agronorte-demo.local"];
    const adminB = userIds["admin@sur-demo.local"];

    // 3. Greenhouses & Sectors for Org A
    const ghA1 = (
      await pg.query(
        `INSERT INTO public.greenhouses (organization_id, code, name, location_notes)
         VALUES ($1, 'INV-A', 'Invernadero Norte A (Demo)', 'Bloque demostrativo principal')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA]
      )
    ).rows[0].id as string;

    const ghA2 = (
      await pg.query(
        `INSERT INTO public.greenhouses (organization_id, code, name, location_notes)
         VALUES ($1, 'INV-B', 'Invernadero Sur B (Demo)', 'Área de aclimatación demostrativa')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA]
      )
    ).rows[0].id as string;

    const secA1 = (
      await pg.query(
        `INSERT INTO public.sectors (organization_id, greenhouse_id, code, name)
         VALUES ($1, $2, 'SEC-A1', 'Sector A1 - Propagación')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA, ghA1]
      )
    ).rows[0].id as string;

    const secA2 = (
      await pg.query(
        `INSERT INTO public.sectors (organization_id, greenhouse_id, code, name)
         VALUES ($1, $2, 'SEC-A2', 'Sector A2 - Crecimiento')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA, ghA1]
      )
    ).rows[0].id as string;

    const secB1 = (
      await pg.query(
        `INSERT INTO public.sectors (organization_id, greenhouse_id, code, name)
         VALUES ($1, $2, 'SEC-B1', 'Sector B1 - Endurecimiento')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA, ghA2]
      )
    ).rows[0].id as string;

    // 4. Genetics (strictly fictional demo entries)
    const gen1 = (
      await pg.query(
        `INSERT INTO public.genetics (organization_id, code, name, species_or_type, documentary_origin, notes)
         VALUES ($1, 'GEN-DEMO-01', 'Variedad Demostrativa Alfa', 'Cultivo demostrativo', 'Documento ficticio de prueba #DEMO-01', 'Solo para pruebas locales')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA]
      )
    ).rows[0].id as string;

    const gen2 = (
      await pg.query(
        `INSERT INTO public.genetics (organization_id, code, name, species_or_type, documentary_origin, notes)
         VALUES ($1, 'GEN-DEMO-02', 'Variedad Demostrativa Beta', 'Cultivo demostrativo', NULL, 'Sin origen documental cargado aún')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA]
      )
    ).rows[0].id as string;

    // 5. Mother plants (only insert if missing to keep history clean & idempotent)
    let mp1Id: string;
    const mp1Check = await pg.query(
      "SELECT id FROM public.mother_plants WHERE organization_id = $1 AND code = 'M-DEMO-001'",
      [orgA]
    );
    if (mp1Check.rowCount && mp1Check.rowCount > 0) {
      mp1Id = mp1Check.rows[0].id;
    } else {
      mp1Id = (
        await pg.query(
          `INSERT INTO public.mother_plants
            (organization_id, code, qr_code, genetic_id, sector_id, registered_at, status, notes, created_by)
           VALUES ($1, 'M-DEMO-001', 'MP-M-DEMO-001', $2, $3, now() - interval '25 days', 'activa', 'Planta madre ficticia para demo', $4)
           RETURNING id`,
          [orgA, gen1, secA1, adminA]
        )
      ).rows[0].id;

      await pg.query(
        `INSERT INTO public.mother_plant_history
          (organization_id, mother_plant_id, change_type, new_sector_id, new_status, reason, occurred_at, recorded_by)
         VALUES ($1, $2, 'registro', $3, 'activa', 'Registro inicial demostrativo', now() - interval '25 days', $4)`,
        [orgA, mp1Id, secA1, adminA]
      );
    }

    let mp2Id: string;
    const mp2Check = await pg.query(
      "SELECT id FROM public.mother_plants WHERE organization_id = $1 AND code = 'M-DEMO-002'",
      [orgA]
    );
    if (mp2Check.rowCount && mp2Check.rowCount > 0) {
      mp2Id = mp2Check.rows[0].id;
    } else {
      mp2Id = (
        await pg.query(
          `INSERT INTO public.mother_plants
            (organization_id, code, qr_code, genetic_id, sector_id, registered_at, status, notes, created_by)
           VALUES ($1, 'M-DEMO-002', 'MP-M-DEMO-002', $2, $3, now() - interval '15 days', 'activa', 'Segunda planta madre ficticia (sin límite configurado)', $4)
           RETURNING id`,
          [orgA, gen2, secA2, adminA]
        )
      ).rows[0].id;

      await pg.query(
        `INSERT INTO public.mother_plant_history
          (organization_id, mother_plant_id, change_type, new_sector_id, new_status, reason, occurred_at, recorded_by)
         VALUES ($1, $2, 'registro', $3, 'activa', 'Registro inicial demostrativo', now() - interval '15 days', $4)`,
        [orgA, mp2Id, secA2, adminA]
      );
    }

    // 6. Optional reference limit ONLY for M-DEMO-001 (M-DEMO-002 stays "Sin límite configurado")
    const limCheck = await pg.query(
      "SELECT 1 FROM public.operational_limits WHERE organization_id = $1 AND mother_plant_id = $2",
      [orgA, mp1Id]
    );
    if (!limCheck.rowCount) {
      await pg.query(
        `INSERT INTO public.operational_limits
          (organization_id, scope_type, mother_plant_id, limit_value, limit_unit, valid_from, valid_to, source_reference, responsible_profile_id, notes)
         VALUES ($1, 'mother_plant', $2, 500, 'plantines', current_date - 30, current_date + 180, 'Referencia interna demo #LIM-DEMO-01', $3, 'Valor referencial ficticio: nunca sustituye el conteo real')`,
        [orgA, mp1Id, adminA]
      );
    }

    // 7. Producers
    const prod1 = (
      await pg.query(
        `INSERT INTO public.producers (organization_id, code, name, document_ref, community_or_zone, phone)
         VALUES ($1, 'PROD-DEMO-01', 'Don Ramón Paredes (Demo)', 'DOC-DEMO-101', 'Colonia Demo Norte', '+595 000 000 001')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgA]
      )
    ).rows[0].id as string;

    await pg.query(
      `INSERT INTO public.producers (organization_id, code, name, document_ref, community_or_zone, phone)
       VALUES ($1, 'PROD-DEMO-02', 'Finca San Isidro (Demo)', 'DOC-DEMO-102', 'Compañía Demo Este', '+595 000 000 002')
       ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name`,
      [orgA]
    );

    // 8. Seedling lots & event-sourced movements
    let lot1Id: string;
    const lot1Check = await pg.query(
      "SELECT id FROM public.seedling_lots WHERE organization_id = $1 AND code = 'L-DEMO-001'",
      [orgA]
    );
    if (lot1Check.rowCount && lot1Check.rowCount > 0) {
      lot1Id = lot1Check.rows[0].id;
    } else {
      lot1Id = (
        await pg.query(
          `INSERT INTO public.seedling_lots
            (organization_id, code, qr_code, mother_plant_id, sector_id, initial_quantity, occurred_at, created_by, notes)
           VALUES ($1, 'L-DEMO-001', 'LT-L-DEMO-001', $2, $3, 200, now() - interval '10 days', $4, 'Lote demostrativo con liberación, descarte y entrega parcial')
           RETURNING id`,
          [orgA, mp1Id, secA1, opA]
        )
      ).rows[0].id;

      // Entrada: +200 en evaluación
      await pg.query(
        `INSERT INTO public.lot_movements
          (organization_id, lot_id, movement_type, quantity, delta_en_evaluacion, reason, occurred_at, created_by)
         VALUES ($1, $2, 'entrada', 200, 200, 'Entrada inicial de lote demostrativo', now() - interval '10 days', $3)`,
        [orgA, lot1Id, opA]
      );

      // Liberación parcial: 120 de evaluación -> liberada disponible
      await pg.query(
        `INSERT INTO public.lot_movements
          (organization_id, lot_id, movement_type, quantity, delta_en_evaluacion, delta_liberada_disponible, reason, occurred_at, created_by)
         VALUES ($1, $2, 'liberacion', 120, -120, 120, 'Control visual aprobado (demo)', now() - interval '6 days', $3)`,
        [orgA, lot1Id, calA]
      );

      // Descarte parcial: 20 de evaluación -> descartada
      await pg.query(
        `INSERT INTO public.lot_movements
          (organization_id, lot_id, movement_type, quantity, delta_en_evaluacion, delta_descartada, reason, occurred_at, created_by)
         VALUES ($1, $2, 'descarte_evaluacion', 20, -20, 20, 'Plantines débiles en selección (demo)', now() - interval '5 days', $3)`,
        [orgA, lot1Id, calA]
      );

      // Entrega parcial: 50 liberados -> entregados
      const del1Id = (
        await pg.query(
          `INSERT INTO public.deliveries
            (organization_id, code, qr_code, producer_id, receipt_reference, occurred_at, responsible_profile_id, notes, idempotency_key)
           VALUES ($1, 'E-DEMO-001', 'ENT-E-DEMO-001', $2, 'REM-DEMO-0001', now() - interval '3 days', $3, 'Primera entrega parcial demostrativa', 'seed-delivery-demo-001')
           RETURNING id`,
          [orgA, prod1, opA]
        )
      ).rows[0].id as string;

      const delItem1Id = (
        await pg.query(
          `INSERT INTO public.delivery_items (organization_id, delivery_id, lot_id, quantity)
           VALUES ($1, $2, $3, 50)
           RETURNING id`,
          [orgA, del1Id, lot1Id]
        )
      ).rows[0].id as string;

      await pg.query(
        `INSERT INTO public.lot_movements
          (organization_id, lot_id, movement_type, quantity, delta_liberada_disponible, delta_entregada, reason, delivery_item_id, occurred_at, created_by)
         VALUES ($1, $2, 'entrega', 50, -50, 50, 'Entrega E-DEMO-001 (comprobante REM-DEMO-0001)', $3, now() - interval '3 days', $4)`,
        [orgA, lot1Id, delItem1Id, opA]
      );
    }

    const lot2Check = await pg.query(
      "SELECT id FROM public.seedling_lots WHERE organization_id = $1 AND code = 'L-DEMO-002'",
      [orgA]
    );
    if (!lot2Check.rowCount) {
      const lot2Id = (
        await pg.query(
          `INSERT INTO public.seedling_lots
            (organization_id, code, qr_code, mother_plant_id, sector_id, initial_quantity, occurred_at, created_by, notes)
           VALUES ($1, 'L-DEMO-002', 'LT-L-DEMO-002', $2, $3, 100, now() - interval '4 days', $4, 'Lote en evaluación listo para inspección')
           RETURNING id`,
          [orgA, mp2Id, secA2, opA]
        )
      ).rows[0].id as string;

      await pg.query(
        `INSERT INTO public.lot_movements
          (organization_id, lot_id, movement_type, quantity, delta_en_evaluacion, reason, occurred_at, created_by)
         VALUES ($1, $2, 'entrada', 100, 100, 'Entrada inicial de lote demostrativo', now() - interval '4 days', $3)`,
        [orgA, lot2Id, opA]
      );
    }

    // 9. Scheduled activities & trace events (distinct occurred_at vs recorded_at)
    const schedCheck = await pg.query(
      "SELECT 1 FROM public.scheduled_activities WHERE organization_id = $1",
      [orgA]
    );
    if (!schedCheck.rowCount) {
      await pg.query(
        `INSERT INTO public.scheduled_activities
          (organization_id, title, category, event_type, greenhouse_id, sector_id, target_type, target_id, scheduled_for, assigned_to, status, notes, created_by)
         VALUES
          ($1, 'Riego matutino Sector A1', 'manejo', 'Riego', $2, $3, 'sector', $3, now() + interval '4 hours', $4, 'pendiente', 'Actividad programada de ejemplo', $5),
          ($1, 'Inspección sanitaria planta M-DEMO-001', 'inspeccion', 'Inspección visual', $2, $3, 'mother_plant', $6, now() + interval '1 day', $7, 'pendiente', 'Verificar estado general', $5)`,
        [orgA, ghA1, secA1, opA, adminA, mp1Id, calA]
      );
    }

    const evCheck = await pg.query(
      "SELECT 1 FROM public.trace_events WHERE organization_id = $1",
      [orgA]
    );
    if (!evCheck.rowCount) {
      await pg.query(
        `INSERT INTO public.trace_events
          (organization_id, category, event_type, occurred_at, recorded_at, greenhouse_id, sector_id, target_type, target_id, responsible_profile_id, responsible_name, measurement_value, measurement_unit, notes, source)
         VALUES
          ($1, 'manejo', 'Poda de limpieza', now() - interval '8 days', now() - interval '8 days' + interval '25 minutes', $2, $3, 'mother_plant', $4, $5, 'Carlos Villalba (Demo Operador)', NULL, NULL, 'Registro manual demostrativo (evento ocurrió 25 min antes de cargarse)', 'manual'),
          ($1, 'medicion', 'Temperatura ambiente', now() - interval '2 days', now() - interval '2 days' + interval '10 minutes', $2, $3, 'lot', $6, $7, 'Miriam Galeano (Demo Calidad)', 24.5, '°C', 'Medición manual demostrativa con termómetro de mano', 'manual')`,
        [orgA, ghA1, secA1, mp1Id, opA, lot1Id, calA]
      );
    }

    // 10. Expansion demo: Simulated sensors (explicitly marked is_simulated=true) & Camera (no IP/stream)
    const sens1Id = (
      await pg.query(
        `INSERT INTO public.sensor_devices
          (organization_id, device_code, name, sector_id, measurement_type, unit, status, is_simulated, stale_after_minutes, last_seen_at)
         VALUES ($1, 'SENS-SIM-01', 'Sensor Simulado Temp A1', $2, 'temperatura', '°C', 'activo', true, 60, now() - interval '10 minutes')
         ON CONFLICT (organization_id, device_code) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at
         RETURNING id`,
        [orgA, secA1]
      )
    ).rows[0].id as string;

    const sens2Id = (
      await pg.query(
        `INSERT INTO public.sensor_devices
          (organization_id, device_code, name, sector_id, measurement_type, unit, status, is_simulated, stale_after_minutes, last_seen_at)
         VALUES ($1, 'SENS-SIM-02', 'Sensor Simulado Humedad B1 (Desactualizado)', $2, 'humedad_relativa', '%', 'sin_senal', true, 30, now() - interval '5 hours')
         ON CONFLICT (organization_id, device_code) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at
         RETURNING id`,
        [orgA, secB1]
      )
    ).rows[0].id as string;

    await pg.query(
      `INSERT INTO public.sensor_readings
        (organization_id, device_id, sector_id, measurement_type, value, unit, measured_at, source, is_simulated, external_event_id)
       VALUES
        ($1, $2, $3, 'temperatura', 26.2, '°C', now() - interval '10 minutes', 'automatico', true, 'sim-seed-001'),
        ($1, $4, $5, 'humedad_relativa', 68.0, '%', now() - interval '5 hours', 'automatico', true, 'sim-seed-002')
       ON CONFLICT (organization_id, device_id, external_event_id) WHERE external_event_id IS NOT NULL DO NOTHING`,
      [orgA, sens1Id, secA1, sens2Id, secB1]
    );

    await pg.query(
      `INSERT INTO public.cameras
        (organization_id, code, name, sector_id, status, last_checked_at, adapter_type, external_ref, notes)
       VALUES ($1, 'CAM-DEMO-01', 'Cámara Sector A1 (Referencia MVP)', $2, 'inactiva', now() - interval '1 day', 'disabled_mvp', 'ext-ref-demo-01', 'Catálogo preparado; visualización de video desactivada en el MVP (sin IP ni credenciales)')
       ON CONFLICT (organization_id, code) DO NOTHING`,
      [orgA, secA1]
    );

    // 11. Integration configs (ALL disabled by default!)
    for (const itype of ["alerts", "n8n", "reports"]) {
      await pg.query(
        `INSERT INTO public.integration_configs (organization_id, integration_type, enabled, settings, updated_by)
         VALUES ($1, $2, false, '{"note": "Desactivado por configuración en MVP"}'::jsonb, $3)
         ON CONFLICT (organization_id, integration_type) DO NOTHING`,
        [orgA, itype, adminA]
      );
    }

    // 12. Seed minimal data for Organization B (for multi-tenant RLS isolation tests)
    const ghB = (
      await pg.query(
        `INSERT INTO public.greenhouses (organization_id, code, name)
         VALUES ($1, 'INV-SUR-1', 'Invernadero Sur 1 (Org B Demo)')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgB]
      )
    ).rows[0].id as string;

    const secSur = (
      await pg.query(
        `INSERT INTO public.sectors (organization_id, greenhouse_id, code, name)
         VALUES ($1, $2, 'SEC-SUR-1', 'Sector Sur 1')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgB, ghB]
      )
    ).rows[0].id as string;

    const genSur = (
      await pg.query(
        `INSERT INTO public.genetics (organization_id, code, name)
         VALUES ($1, 'GEN-SUR-01', 'Genética Demo Org B')
         ON CONFLICT (organization_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgB]
      )
    ).rows[0].id as string;

    const mpSurCheck = await pg.query(
      "SELECT 1 FROM public.mother_plants WHERE organization_id = $1 AND code = 'M-SUR-001'",
      [orgB]
    );
    if (!mpSurCheck.rowCount) {
      await pg.query(
        `INSERT INTO public.mother_plants
          (organization_id, code, qr_code, genetic_id, sector_id, registered_at, status, created_by)
         VALUES ($1, 'M-SUR-001', 'MP-M-SUR-001', $2, $3, now(), 'activa', $4)`,
        [orgB, genSur, secSur, adminB]
      );
    }

    console.log("[seed] Fictional demo seed completed successfully.");
    console.log("[seed] Demo accounts:");
    for (const u of DEMO_USERS) {
      console.log(`  - ${u.orgCode} | ${u.role.padEnd(8)} | ${u.email} | ${u.password}`);
    }
  } finally {
    await pg.end();
  }
}

seed().catch((err) => {
  console.error("[seed] FAILED:", err);
  process.exit(1);
});
