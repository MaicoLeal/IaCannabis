import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

const createCatalogSchema = z.discriminatedUnion("entity", [
  z.object({
    entity: z.literal("greenhouse"),
    code: z.string().min(2).max(40),
    name: z.string().min(2).max(120),
    location_notes: z.string().max(400).optional().nullable(),
  }),
  z.object({
    entity: z.literal("sector"),
    greenhouse_id: z.string().uuid(),
    code: z.string().min(2).max(40),
    name: z.string().min(2).max(120),
  }),
  z.object({
    entity: z.literal("genetic"),
    code: z.string().min(2).max(40),
    name: z.string().min(2).max(120),
    species_or_type: z.string().max(120).optional().nullable(),
    documentary_origin: z.string().max(300).optional().nullable(),
    notes: z.string().max(500).optional().nullable(),
  }),
  z.object({
    entity: z.literal("producer"),
    code: z.string().min(2).max(40),
    name: z.string().min(2).max(160),
    document_ref: z.string().max(80).optional().nullable(),
    community_or_zone: z.string().max(160).optional().nullable(),
    phone: z.string().max(40).optional().nullable(),
  }),
  z.object({
    entity: z.literal("operational_limit"),
    scope_type: z.enum(["organization", "genetic", "mother_plant"]),
    genetic_id: z.string().uuid().optional().nullable(),
    mother_plant_id: z.string().uuid().optional().nullable(),
    limit_value: z.number().positive(),
    limit_unit: z.string().min(1).max(40),
    valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    valid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    source_reference: z.string().min(2).max(200),
    notes: z.string().max(500).optional().nullable(),
  }),
]);

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { supabase } = ctx;
  const [gh, sec, gen, prod, limits, profiles] = await Promise.all([
    supabase.from("greenhouses").select("*").order("code"),
    supabase.from("sectors").select("*, greenhouses(code, name)").order("code"),
    supabase.from("genetics").select("*").order("code"),
    supabase.from("producers").select("*").order("code"),
    supabase
      .from("operational_limits")
      .select("*, profiles(full_name), genetics(code, name), mother_plants(code)")
      .order("created_at", { ascending: false }),
    supabase.from("profiles").select("id, full_name, role, email, active").order("full_name"),
  ]);

  const err = gh.error || sec.error || gen.error || prod.error || limits.error || profiles.error;
  if (err) return mapDbErrorToResponse(err);

  return NextResponse.json({
    greenhouses: gh.data ?? [],
    sectors: sec.data ?? [],
    genetics: gen.data ?? [],
    producers: prod.data ?? [],
    operational_limits: limits.data ?? [],
    profiles: profiles.data ?? [],
  });
}

export async function POST(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = createCatalogSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const item = parsed.data;
  const allowedRoles =
    item.entity === "operational_limit"
      ? PERMISSIONS.configureLimits
      : PERMISSIONS.manageCatalogs;

  if (!canPerform(ctx.profile.role, allowedRoles)) {
    return jsonError("Tu perfil no tiene permiso para registrar este catálogo.", 403, "FORBIDDEN");
  }

  const orgId = ctx.profile.organization_id;

  if (item.entity === "greenhouse") {
    const { data, error } = await ctx.supabase
      .from("greenhouses")
      .insert({
        organization_id: orgId,
        code: item.code.trim().toUpperCase(),
        name: item.name.trim(),
        location_notes: item.location_notes ?? null,
      })
      .select()
      .single();
    if (error) return mapDbErrorToResponse(error);
    return NextResponse.json({ data }, { status: 201 });
  }

  if (item.entity === "sector") {
    const { data, error } = await ctx.supabase
      .from("sectors")
      .insert({
        organization_id: orgId,
        greenhouse_id: item.greenhouse_id,
        code: item.code.trim().toUpperCase(),
        name: item.name.trim(),
      })
      .select()
      .single();
    if (error) return mapDbErrorToResponse(error);
    return NextResponse.json({ data }, { status: 201 });
  }

  if (item.entity === "genetic") {
    const { data, error } = await ctx.supabase
      .from("genetics")
      .insert({
        organization_id: orgId,
        code: item.code.trim().toUpperCase(),
        name: item.name.trim(),
        species_or_type: item.species_or_type ?? null,
        documentary_origin: item.documentary_origin ?? null,
        notes: item.notes ?? null,
      })
      .select()
      .single();
    if (error) return mapDbErrorToResponse(error);
    return NextResponse.json({ data }, { status: 201 });
  }

  if (item.entity === "producer") {
    const { data, error } = await ctx.supabase
      .from("producers")
      .insert({
        organization_id: orgId,
        code: item.code.trim().toUpperCase(),
        name: item.name.trim(),
        document_ref: item.document_ref ?? null,
        community_or_zone: item.community_or_zone ?? null,
        phone: item.phone ?? null,
      })
      .select()
      .single();
    if (error) return mapDbErrorToResponse(error);
    return NextResponse.json({ data }, { status: 201 });
  }

  // operational_limit
  const { data, error } = await ctx.supabase
    .from("operational_limits")
    .insert({
      organization_id: orgId,
      scope_type: item.scope_type,
      genetic_id: item.scope_type === "genetic" ? item.genetic_id ?? null : null,
      mother_plant_id: item.scope_type === "mother_plant" ? item.mother_plant_id ?? null : null,
      limit_value: item.limit_value,
      limit_unit: item.limit_unit.trim(),
      valid_from: item.valid_from,
      valid_to: item.valid_to ?? null,
      source_reference: item.source_reference.trim(),
      responsible_profile_id: ctx.profile.id,
      notes: item.notes ?? null,
    })
    .select()
    .single();
  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
