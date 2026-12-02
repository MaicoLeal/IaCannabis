import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { UserProfile } from "@/domain/types";

function getPublicConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or ANON_KEY");
  }
  return { url, anonKey };
}

export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const { url, anonKey } = getPublicConfig();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component where setting cookies is read-only
        }
      },
    },
  });
}

export function createSupabaseBearerClient(accessToken: string): SupabaseClient {
  const { url, anonKey } = getPublicConfig();
  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface AuthContext {
  supabase: SupabaseClient;
  user: User;
  profile: UserProfile;
}

/**
 * Resolves the authenticated Supabase client + active organization profile.
 * Supports both SSR cookies (browser) and Bearer JWTs (API/tests).
 * Always executes under the caller's JWT so Postgres RLS is strictly enforced.
 */
export async function getAuthenticatedContext(request?: Request): Promise<AuthContext | null> {
  const authHeader = request?.headers.get("authorization");
  const bearerToken = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;

  const supabase = bearerToken
    ? createSupabaseBearerClient(bearerToken)
    : await createSupabaseServerClient();

  const {
    data: { user },
    error: userError,
  } = bearerToken ? await supabase.auth.getUser(bearerToken) : await supabase.auth.getUser();

  if (userError || !user) {
    return null;
  }

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("id, organization_id, full_name, email, role, active, organizations(name, code)")
    .eq("id", user.id)
    .eq("active", true)
    .single();

  if (profileError || !profileRow) {
    return null;
  }

  const orgRel = Array.isArray(profileRow.organizations)
    ? profileRow.organizations[0]
    : profileRow.organizations;

  const profile: UserProfile = {
    id: profileRow.id,
    organization_id: profileRow.organization_id,
    organization_name: orgRel?.name,
    organization_code: orgRel?.code,
    full_name: profileRow.full_name,
    email: profileRow.email,
    role: profileRow.role,
    active: profileRow.active,
  };

  return { supabase, user, profile };
}
