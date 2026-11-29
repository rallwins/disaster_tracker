import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = () => process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = () => process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function isDatabaseConfigured(): boolean {
  return !!(url() && anonKey());
}

export function isIngestionConfigured(): boolean {
  return !!(url() && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

let readClient: SupabaseClient | null = null;
let serviceClient: SupabaseClient | null = null;

/** Read-only client (anon key): all reads go through RLS. */
export function getReadClient(): SupabaseClient {
  if (!isDatabaseConfigured()) throw new Error("Supabase is not configured");
  readClient ??= createClient(url()!, anonKey()!, { auth: { persistSession: false, autoRefreshToken: false } });
  return readClient;
}

/** Service-role client: ingestion only. Never import from client components. */
export function getServiceClient(): SupabaseClient {
  if (!isIngestionConfigured()) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured");
  serviceClient ??= createClient(url()!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  return serviceClient;
}
