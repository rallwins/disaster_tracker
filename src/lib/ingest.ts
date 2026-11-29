import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toRow } from "./db/rows";
import { ADAPTERS } from "./providers/registry";
import type { ProviderAdapter } from "./providers/types";
import { validateEvents } from "./validation";

const CHUNK = 200;
const MAX_BACKOFF_S = 3600;

export interface ProviderRunResult {
  providerId: string;
  status: "ok" | "failed" | "skipped";
  reason?: string;
  fetched?: number;
  rejected?: number;
  inserted?: number;
  updated?: number;
  unchanged?: number;
  resolved?: number;
  durationMs?: number;
}

/** Next attempt after `failures` consecutive failures: interval · 2^(failures-1), capped at 1 h. */
export function backoffSeconds(intervalS: number, failures: number): number {
  return Math.min(Math.max(intervalS, intervalS * 2 ** Math.max(0, failures - 1)), Math.max(intervalS, MAX_BACKOFF_S));
}

async function ingestProvider(db: SupabaseClient, adapter: ProviderAdapter, p: { poll_interval_seconds: number; consecutive_failures: number }): Promise<ProviderRunResult> {
  const startedAt = new Date();
  const t0 = Date.now();
  const run = await db.from("ingestion_runs").insert({ provider_id: adapter.id, started_at: startedAt.toISOString() }).select("id").single();
  const runId = run.data?.id as number | undefined;
  try {
    const fetched = await adapter.fetchEvents(startedAt);
    const { valid, rejected } = validateEvents(fetched);
    const totals = { inserted: 0, updated: 0, unchanged: 0 };
    for (let i = 0; i < valid.length; i += CHUNK) {
      const { data, error } = await db.rpc("ingest_events", { p_events: valid.slice(i, i + CHUNK).map(toRow) });
      if (error) throw new Error(`ingest_events: ${error.message}`);
      totals.inserted += data.inserted;
      totals.updated += data.updated;
      totals.unchanged += data.unchanged;
    }
    // Guard: an empty (possibly broken) feed must not resolve everything.
    let resolved = 0;
    if (valid.length > 0) {
      const r = await db.rpc("resolve_missing_events", { p_provider: adapter.id, p_seen_ids: valid.map((e) => e.id) });
      if (r.error) throw new Error(`resolve_missing_events: ${r.error.message}`);
      resolved = r.data as number;
    }
    const durationMs = Date.now() - t0;
    const now = new Date();
    await db.from("providers").update({
      last_attempt_at: startedAt.toISOString(), last_success_at: now.toISOString(), last_error: null, consecutive_failures: 0,
      last_duration_ms: durationMs, last_event_count: valid.length,
      next_run_at: new Date(now.getTime() + p.poll_interval_seconds * 1000).toISOString(), updated_at: now.toISOString(),
    }).eq("id", adapter.id);
    if (runId) await db.from("ingestion_runs").update({
      finished_at: now.toISOString(), ok: true, fetched: fetched.length, rejected: rejected.length, ...totals, resolved, duration_ms: durationMs,
      error: rejected.length ? `rejected: ${rejected.slice(0, 5).map((r) => `${r.id} (${r.reason})`).join("; ")}` : null,
    }).eq("id", runId);
    return { providerId: adapter.id, status: "ok", fetched: fetched.length, rejected: rejected.length, ...totals, resolved, durationMs };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const failures = p.consecutive_failures + 1;
    const now = new Date();
    await db.from("providers").update({
      last_attempt_at: startedAt.toISOString(), last_error: msg, last_error_at: now.toISOString(), consecutive_failures: failures,
      next_run_at: new Date(now.getTime() + backoffSeconds(p.poll_interval_seconds, failures) * 1000).toISOString(), updated_at: now.toISOString(),
    }).eq("id", adapter.id);
    if (runId) await db.from("ingestion_runs").update({ finished_at: now.toISOString(), ok: false, error: msg, duration_ms: Date.now() - t0 }).eq("id", runId);
    console.error(`[ingest] ${adapter.id} failed:`, msg);
    return { providerId: adapter.id, status: "failed", reason: msg, durationMs: Date.now() - t0 };
  }
}

/** Runs every provider that is enabled and due (or all, with force). Providers run concurrently and fail independently. */
export async function runIngestion(db: SupabaseClient, opts: { force?: boolean; only?: string[] } = {}): Promise<ProviderRunResult[]> {
  const { data: rows, error } = await db.from("providers").select("id, enabled, poll_interval_seconds, consecutive_failures, next_run_at");
  if (error) throw new Error(`providers query failed: ${error.message}`);
  const now = Date.now();
  const results = await Promise.all(
    ADAPTERS.filter((a) => !opts.only?.length || opts.only.includes(a.id)).map(async (a): Promise<ProviderRunResult> => {
      const p = rows?.find((r) => r.id === a.id);
      if (!p) return { providerId: a.id, status: "skipped", reason: "no providers row (run migrations)" };
      if (!p.enabled) return { providerId: a.id, status: "skipped", reason: "disabled" };
      if (!opts.force && Date.parse(p.next_run_at) > now) return { providerId: a.id, status: "skipped", reason: `not due until ${p.next_run_at}` };
      return ingestProvider(db, a, p);
    }),
  );
  await db.rpc("prune_operational_logs");
  return results;
}
