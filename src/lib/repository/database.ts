import "server-only";
import { fromRow, historyFromRow } from "../db/rows";
import { getReadClient } from "../db/supabase";
import type { DisasterStatistics, HazardType, ProviderStatus } from "../types";
import { layerProviderStatuses } from "./layerProviders";
import type { EventRepository } from "./types";

function windowStart(window: "24h" | "7d" | "all"): string | undefined {
  return window === "24h" ? new Date(Date.now() - 864e5).toISOString() : window === "7d" ? new Date(Date.now() - 7 * 864e5).toISOString() : undefined;
}

async function providerStatuses(): Promise<ProviderStatus[]> {
  const { data, error } = await getReadClient().from("providers").select("*").eq("kind", "incidents").order("id");
  if (error) throw new Error(`providers query failed: ${error.message}`);
  const incidents: ProviderStatus[] = (data ?? []).map((p) => ({
    providerId: p.id,
    name: p.name,
    homepage: p.homepage ?? "",
    hazards: (p.hazards ?? []) as HazardType[],
    kind: "incidents",
    configured: p.enabled,
    ok: p.enabled && !!p.last_success_at && p.consecutive_failures === 0,
    error: p.consecutive_failures > 0 ? p.last_error ?? "Unknown error" : !p.last_success_at ? "Not yet ingested" : undefined,
    lastSuccessAt: p.last_success_at ?? undefined,
    lastAttemptAt: p.last_attempt_at ?? undefined,
    latencyMs: p.last_duration_ms ?? undefined,
    eventCount: p.last_event_count ?? 0,
    pollIntervalSeconds: p.poll_interval_seconds,
    nextRunAt: p.next_run_at ?? undefined,
    consecutiveFailures: p.consecutive_failures,
  }));
  return [...incidents, ...layerProviderStatuses()];
}

const newestSuccess = (ps: ProviderStatus[]) =>
  ps.filter((p) => p.kind === "incidents" && p.lastSuccessAt).map((p) => p.lastSuccessAt!).sort().at(-1) ?? new Date(0).toISOString();

export const databaseRepository: EventRepository = {
  mode: "database",
  async search(q) {
    const db = getReadClient();
    const from = q.from ?? windowStart(q.window);
    const [res, providers] = await Promise.all([
      db.rpc("search_disasters", {
        p_hazards: q.hazards.length ? q.hazards : null,
        p_severities: q.severities.length ? q.severities : null,
        p_providers: q.providers.length ? q.providers : null,
        p_status: q.status === "all" ? null : q.status,
        p_from: from ?? null,
        p_to: q.to ?? null,
        p_q: q.q || null,
        p_area: q.area || null,
        p_bbox: q.bbox ?? null,
        p_lat: q.lat ?? null,
        p_lon: q.lon ?? null,
        p_radius_km: q.radiusKm ?? null,
        p_sort: q.sort,
        p_limit: q.limit,
        p_offset: q.offset,
      }),
      providerStatuses(),
    ]);
    if (res.error) throw new Error(`search_disasters failed: ${res.error.message}`);
    const rows = (res.data ?? []) as { event: Record<string, unknown>; distance_km: number | null; total_count: number }[];
    return {
      events: rows.map((r) => ({ ...fromRow(r.event), raw: undefined, distanceKm: r.distance_km ?? undefined })),
      total: rows[0] ? Number(rows[0].total_count) : 0,
      fetchedAt: newestSuccess(providers),
      providers,
      mode: "database",
    };
  },
  async get(id) {
    const db = getReadClient();
    const [ev, hist, dups] = await Promise.all([
      db.from("disaster_events").select("*").eq("id", id).maybeSingle(),
      db.from("disaster_event_history").select("*").eq("event_id", id).order("recorded_at", { ascending: true }).limit(200),
      db.from("disaster_events").select("provider_id, source_url, severity, severity_detail").eq("duplicate_of", id),
    ]);
    if (ev.error) throw new Error(ev.error.message);
    if (!ev.data) return null;
    const event = fromRow(ev.data);
    if (dups.data?.length)
      event.alsoReportedBy = dups.data.map((d) => ({ providerId: d.provider_id, url: d.source_url, note: `${d.provider_id}: ${d.severity} alert${d.severity_detail ? ` — ${d.severity_detail}` : ""}` }));
    return { event, history: (hist.data ?? []).map(historyFromRow) };
  },
  async statistics({ from, to }) {
    const { data, error } = await getReadClient().rpc("disaster_statistics", { p_from: from ?? null, p_to: to ?? null });
    if (error) throw new Error(error.message);
    return data as DisasterStatistics;
  },
  providers: providerStatuses,
};
