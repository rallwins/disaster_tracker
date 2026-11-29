import "server-only";
import { haversineKm } from "../dedupe";
import { applyFilters, inBbox, sortEvents } from "../filters";
import { loadAll } from "../providers/registry";
import type { DisasterStatistics } from "../types";
import { layerProviderStatuses } from "./layerProviders";
import type { EventRepository } from "./types";

/**
 * DEVELOPMENT MODE: no database. Providers are fetched per request (with
 * short HTTP caching). Real data, but no persistence, no change history and
 * no realtime push.
 */
export const liveRepository: EventRepository = {
  mode: "live",
  async search(q) {
    const { events, providers, fetchedAt } = await loadAll();
    const origin = q.lat != null && q.lon != null ? { lat: q.lat, lon: q.lon } : undefined;
    let list = applyFilters(events, q);
    if (q.from) list = list.filter((e) => e.eventTimestamp >= new Date(q.from!).toISOString());
    if (q.to) list = list.filter((e) => e.eventTimestamp <= new Date(q.to!).toISOString());
    if (q.bbox) list = list.filter((e) => inBbox(e, q.bbox!));
    const withDist = list.map((e) => ({ ...e, distanceKm: origin ? haversineKm(origin.lat, origin.lon, e.latitude, e.longitude) : undefined }));
    const inRadius = origin && q.radiusKm ? withDist.filter((e) => e.distanceKm! <= q.radiusKm!) : withDist;
    const sorted = sortEvents(inRadius, q.sort, origin);
    return {
      events: sorted.slice(q.offset, q.offset + q.limit).map((e) => ({ ...e, raw: undefined })),
      total: sorted.length,
      fetchedAt,
      providers: [...providers, ...layerProviderStatuses()],
      mode: "live",
    };
  },
  async get(id) {
    const { events } = await loadAll();
    const event = events.find((e) => e.id === id);
    return event ? { event, history: [] } : null;
  },
  async statistics({ from, to }) {
    const { events } = await loadAll();
    const now = Date.now();
    const list = events.filter((e) => (!from || e.eventTimestamp >= new Date(from).toISOString()) && (!to || e.eventTimestamp <= new Date(to).toISOString()));
    const count = <K extends string>(key: (e: (typeof list)[number]) => K) =>
      list.reduce<Record<string, number>>((m, e) => ((m[key(e)] = (m[key(e)] ?? 0) + 1), m), {});
    return {
      total: list.length,
      active: list.filter((e) => e.status === "active").length,
      last24h: list.filter((e) => now - Date.parse(e.eventTimestamp) <= 864e5).length,
      bySeverity: count((e) => e.severity),
      byHazard: count((e) => e.hazardType),
      byProvider: count((e) => e.providerId),
    } as DisasterStatistics;
  },
  async providers() {
    const { providers } = await loadAll();
    return [...providers, ...layerProviderStatuses()];
  },
};
