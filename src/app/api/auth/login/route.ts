import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { jsonError } from "@/lib/http";

const loginSchema = z.object({
  email: z.string().email("Correo electrónico inválido."),
  password: z.string().min(6, "Contraseña inválida."),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Cuerpo JSON inválido.", 400);
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Datos de acceso inválidos.", 400);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email.trim().toLowerCase(),
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return jsonError("Correo o contraseña incorrectos.", 401, "INVALID_CREDENTIALS");
  }

  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, organization_id, full_name, email, role, active")
    .eq("id", data.user.id)
    .eq("active", true)
    .single();

  if (profErr || !profile) {
    await supabase.auth.signOut();
    return jsonError("Tu usuario no tiene un perfil activo asignado en ninguna organización.", 403);
  }

  return NextResponse.json({
    user: { id: data.user.id, email: data.user.email },
    profile,
  });
}
