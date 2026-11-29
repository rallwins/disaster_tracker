import type { DisasterEvent } from "./types";

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

const MAX_KM = 150;
const MAX_MS = 20 * 60 * 1000;
const MAX_MAG_DIFF = 0.7;

/**
 * Cross-provider earthquake dedup: a GDACS quake that matches a USGS quake
 * (≤150 km, ≤20 min, similar magnitude) is folded into the USGS record, which is
 * retained as primary; the GDACS link is kept in `alsoReportedBy`.
 * Same-provider duplicates (identical id) are also collapsed.
 */
export function dedupeEvents(events: DisasterEvent[]): DisasterEvent[] {
  const byId = new Map<string, DisasterEvent>();
  for (const e of events) if (!byId.has(e.id)) byId.set(e.id, { ...e });
  const all = [...byId.values()];
  const usgs = all.filter((e) => e.providerId === "usgs");
  const dropped = new Set<string>();
  for (const g of all) {
    if (g.providerId !== "gdacs" || g.hazardType !== "earthquake") continue;
    const match = usgs.find(
      (u) =>
        Math.abs(Date.parse(u.eventTimestamp) - Date.parse(g.eventTimestamp)) <= MAX_MS &&
        haversineKm(u.latitude, u.longitude, g.latitude, g.longitude) <= MAX_KM &&
        (u.magnitude == null || g.magnitude == null || Math.abs(u.magnitude - g.magnitude) <= MAX_MAG_DIFF),
    );
    if (match) {
      match.alsoReportedBy = [
        ...(match.alsoReportedBy ?? []),
        { providerId: "gdacs", url: g.sourceUrl, note: g.severityDetail ? `GDACS: ${g.severity} alert — ${g.severityDetail}` : `GDACS alert: ${g.severity}` },
      ];
      dropped.add(g.id);
    }
  }
  return all.filter((e) => !dropped.has(e.id));
}
