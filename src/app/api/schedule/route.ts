import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { canPerform, PERMISSIONS } from "@/domain/rbac";

const createScheduleSchema = z.object({
  title: z.string().min(2).max(160),
  category: z.enum(["manejo", "nutricion", "inspeccion", "medicion"]),
  event_type: z.string().min(2).max(120),
  target_type: z.enum(["greenhouse", "sector", "mother_plant", "lot"]),
  target_id: z.string().uuid(),
  greenhouse_id: z.string().uuid().optional().nullable(),
  sector_id: z.string().uuid().optional().nullable(),
  scheduled_for: z.string().datetime({ offset: true }),
  assigned_to: z.string().uuid().optional().nullable(),
  notes: z.string().max(600).optional().nullable(),
});

const patchScheduleSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["pendiente", "cancelada"]),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { data, error } = await ctx.supabase
    .from("scheduled_activities")
    .select("*, greenhouses(code, name), sectors(code, name), assignee:profiles!scheduled_activities_assigned_to_fkey(full_name)")
    .order("scheduled_for", { ascending: true })
    .limit(100);

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ activities: data ?? [] });
}

export async function POST(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");
  if (!canPerform(ctx.profile.role, PERMISSIONS.manageSchedule)) {
    return jsonError("Tu perfil no puede programar actividades.", 403, "FORBIDDEN");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = createScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase
    .from("scheduled_activities")
    .insert({
      organization_id: ctx.profile.organization_id,
      title: parsed.data.title.trim(),
      category: parsed.data.category,
      event_type: parsed.data.event_type.trim(),
      target_type: parsed.data.target_type,
      target_id: parsed.data.target_id,
      greenhouse_id: parsed.data.greenhouse_id ?? null,
      sector_id: parsed.data.sector_id ?? null,
      scheduled_for: parsed.data.scheduled_for,
      assigned_to: parsed.data.assigned_to ?? ctx.profile.id,
      notes: parsed.data.notes ?? null,
      created_by: ctx.profile.id,
    })
    .select()
    .single();

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");
  if (!canPerform(ctx.profile.role, PERMISSIONS.manageSchedule)) {
    return jsonError("Tu perfil no puede modificar la agenda.", 403, "FORBIDDEN");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = patchScheduleSchema.safeParse(body);
  if (!parsed.success) return jsonError("Datos inválidos.", 400);

  const { data, error } = await ctx.supabase
    .from("scheduled_activities")
    .update({ status: parsed.data.status, updated_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .select()
    .single();

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data });
}
