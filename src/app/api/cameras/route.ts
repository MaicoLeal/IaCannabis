import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError, mapDbErrorToResponse } from "@/lib/http";
import { canPerform, PERMISSIONS } from "@/domain/rbac";
import { getCameraViewerAdapter, type CameraCatalogRecord } from "@/lib/adapters/camera-adapter";

const createCameraSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  sector_id: z.string().uuid(),
  status: z.enum(["activa", "inactiva", "mantenimiento", "sin_conexion"]).default("inactiva"),
  external_ref: z.string().max(120).optional().nullable(),
  notes: z.string().max(400).optional().nullable(),
});

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { data, error } = await ctx.supabase
    .from("cameras")
    .select("id, code, name, sector_id, status, last_checked_at, adapter_type, notes, sectors(code, name, greenhouses(code, name))")
    .order("code");

  if (error) return mapDbErrorToResponse(error);

  const adapter = getCameraViewerAdapter();
  const cameras = (data ?? []).map((cam) => ({
    ...cam,
    viewer: adapter.authorizeView(cam as unknown as CameraCatalogRecord, ctx.profile.role),
  }));

  return NextResponse.json({ cameras });
}

export async function POST(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");
  if (!canPerform(ctx.profile.role, PERMISSIONS.manageSensorsAndCameras)) {
    return jsonError("Solo Administrador puede registrar cámaras.", 403, "FORBIDDEN");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = createCameraSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
  }

  const { data, error } = await ctx.supabase
    .from("cameras")
    .insert({
      organization_id: ctx.profile.organization_id,
      code: parsed.data.code.trim().toUpperCase(),
      name: parsed.data.name.trim(),
      sector_id: parsed.data.sector_id,
      status: parsed.data.status,
      last_checked_at: new Date().toISOString(),
      adapter_type: "disabled_mvp",
      external_ref: parsed.data.external_ref ?? null,
      notes: parsed.data.notes ?? null,
    })
    .select()
    .single();

  if (error) return mapDbErrorToResponse(error);
  return NextResponse.json({ data }, { status: 201 });
}
