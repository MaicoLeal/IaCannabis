import { createClient } from "@supabase/supabase-js";

/**
 * Privileged server-only Supabase client.
 * NEVER import this module in client components.
 * Used exclusively by server-to-server sensor ingestion after verifying device token.
 */
export function createSupabaseServiceClient() {
  if (typeof window !== "undefined") {
    throw new Error("SECURITY_VIOLATION: Service role client cannot run in browser.");
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
