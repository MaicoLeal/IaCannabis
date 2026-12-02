import dotenv from "dotenv";
import { Client } from "pg";
import { createClient } from "@supabase/supabase-js";

const envFile = process.env.ENV_FILE || ".env.local";
dotenv.config({ path: envFile });
dotenv.config();

/**
 * Operational bootstrap (ZERO fictional plants, lots, deliveries, or simulated sensors).
 * Creates only the clean operational organization and initial Admin user from env vars:
 *   OPERATIONAL_ORG_CODE (default: AGRONORTE)
 *   OPERATIONAL_ORG_NAME (default: Cooperativa Agronorte)
 *   OPERATIONAL_ADMIN_EMAIL (required)
 *   OPERATIONAL_ADMIN_PASSWORD (required, min 12 chars)
 *   OPERATIONAL_ADMIN_NAME (default: Administrador Agronorte)
 */
async function bootstrapOperational() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.OPERATIONAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.OPERATIONAL_ADMIN_PASSWORD;
  const fullName = process.env.OPERATIONAL_ADMIN_NAME?.trim() || "Administrador Agronorte";
  const orgCode = process.env.OPERATIONAL_ORG_CODE?.trim().toUpperCase() || "AGRONORTE";
  const orgName = process.env.OPERATIONAL_ORG_NAME?.trim() || "Cooperativa Agronorte";

  if (!supabaseUrl || !serviceKey || !databaseUrl) {
    throw new Error("Faltan NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY o DATABASE_URL.");
  }
  if (!email || !password || password.length < 12) {
    throw new Error(
      "Defina OPERATIONAL_ADMIN_EMAIL y OPERATIONAL_ADMIN_PASSWORD (mínimo 12 caracteres) para inicializar la base operacional limpia."
    );
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const pg = new Client({ connectionString: databaseUrl });
  await pg.connect();

  try {
    const orgId = (
      await pg.query(
        `INSERT INTO public.organizations (code, name, timezone)
         VALUES ($1, $2, 'America/Asuncion')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [orgCode, orgName]
      )
    ).rows[0].id as string;

    const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (listErr) throw new Error(listErr.message);

    let userId = listed.users.find((u) => u.email?.toLowerCase() === email)?.id;
    if (!userId) {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createErr || !created.user) throw new Error(createErr?.message ?? "No se pudo crear usuario.");
      userId = created.user.id;
    }

    await pg.query(
      `INSERT INTO public.profiles (id, organization_id, full_name, email, role, active)
       VALUES ($1, $2, $3, $4, 'admin', true)
       ON CONFLICT (id) DO UPDATE
         SET organization_id = EXCLUDED.organization_id,
             full_name = EXCLUDED.full_name,
             role = 'admin',
             active = true`,
      [userId, orgId, fullName, email]
    );

    for (const itype of ["alerts", "n8n", "reports"]) {
      await pg.query(
        `INSERT INTO public.integration_configs (organization_id, integration_type, enabled, settings, updated_by)
         VALUES ($1, $2, false, '{}'::jsonb, $3)
         ON CONFLICT (organization_id, integration_type) DO NOTHING`,
        [orgId, itype, userId]
      );
    }

    console.log(`[bootstrap-operational] Organización '${orgCode}' lista sin datos ficticios.`);
    console.log(`[bootstrap-operational] Administrador configurado: ${email}`);
  } finally {
    await pg.end();
  }
}

bootstrapOperational().catch((err) => {
  console.error("[bootstrap-operational] FAILED:", err);
  process.exit(1);
});
