import { dedupeEvents } from "../dedupe";
import type { DisasterEvent, ProviderStatus } from "../types";
import { gdacsAdapter } from "./gdacs";
import type { ProviderAdapter } from "./types";
import { usgsAdapter } from "./usgs";

/** Add new providers (IMD, FIRMS, government CAP feeds…) here; nothing else changes. */
export const ADAPTERS: ProviderAdapter[] = [usgsAdapter, gdacsAdapter];

export interface IngestResult {
  events: DisasterEvent[];
  providers: ProviderStatus[];
  fetchedAt: string;
}

export async function loadAll(): Promise<IngestResult> {
  const now = new Date();
  const settled = await Promise.all(
    ADAPTERS.map(async (a) => {
      const t0 = Date.now();
      try {
        const events = await a.fetchEvents(now);
        return { a, events, status: { ok: true, latencyMs: Date.now() - t0, lastSuccessAt: new Date().toISOString(), eventCount: events.length } };
      } catch (e) {
        return {
          a,
          events: [] as DisasterEvent[],
          status: { ok: false, error: e instanceof Error ? e.message : "Unknown error", latencyMs: Date.now() - t0, eventCount: 0 },
        };
      }
    }),
  );
  return {
    events: dedupeEvents(settled.flatMap((s) => s.events)),
    providers: settled.map((s) => ({ providerId: s.a.id, name: s.a.name, homepage: s.a.homepage, hazards: s.a.hazards, kind: "incidents" as const, configured: true, ...s.status })),
    fetchedAt: now.toISOString(),
  };
}
