import { z } from "zod";
import { haversineKm } from "./dedupe";
import { SEVERITY_META, type DisasterEvent, type HazardType, type Severity } from "./types";

export const HAZARD_VALUES = [
  "earthquake", "flood", "tropical_cyclone", "hurricane_typhoon", "wildfire", "volcano", "landslide",
  "tsunami", "severe_weather", "tornado", "drought", "extreme_heat", "extreme_cold", "nuclear_accident", "other",
] as const;
export const SEVERITY_VALUES = ["critical", "high", "moderate", "low", "unknown"] as const;

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").filter(Boolean) : []))
    .pipe(z.array(z.enum(values)));

export const querySchema = z.object({
  hazards: csv(HAZARD_VALUES),
  severities: csv(SEVERITY_VALUES),
  providers: z.string().optional().transform((s) => (s ? s.split(",").filter(Boolean) : [])),
  status: z.enum(["active", "resolved", "all"]).default("all"),
  window: z.enum(["24h", "7d", "all"]).default("all"),
  q: z.string().trim().max(100).optional(),
  area: z.string().trim().max(100).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  bbox: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map(Number) : undefined))
    .refine((b) => !b || (b.length === 4 && b.every(Number.isFinite) && b[1] < b[3] && Math.abs(b[0]) <= 180 && Math.abs(b[2]) <= 180 && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90), "bbox must be west,south,east,north"),
  radiusKm: z.coerce.number().positive().max(5000).optional(),
  sort: z.enum(["recent", "severity", "nearest"]).default("recent"),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
  offset: z.coerce.number().int().min(0).default(0),
});

export interface Filters {
  hazards: HazardType[];
  severities: Severity[];
  providers: string[];
  status: "active" | "resolved" | "all";
  window: "24h" | "7d" | "all";
  q?: string;
  /** Matches `country` or `region` exactly. */
  area?: string;
}

export const EMPTY_FILTERS: Filters = { hazards: [], severities: [], providers: [], status: "all", window: "all" };

export function activeFilterCount(f: Filters): number {
  return (f.hazards.length ? 1 : 0) + (f.severities.length ? 1 : 0) + (f.providers.length ? 1 : 0) +
    (f.status !== "all" ? 1 : 0) + (f.window !== "all" ? 1 : 0) + (f.q ? 1 : 0) + (f.area ? 1 : 0);
}

/** One implementation used by both the API and the client, so map and feed can never disagree. */
export function applyFilters(events: DisasterEvent[], f: Filters, now = Date.now()): DisasterEvent[] {
  const q = f.q?.toLowerCase();
  const cutoff = f.window === "24h" ? now - 864e5 : f.window === "7d" ? now - 7 * 864e5 : -Infinity;
  return events.filter(
    (e) =>
      (!f.hazards.length || f.hazards.includes(e.hazardType)) &&
      (!f.severities.length || f.severities.includes(e.severity)) &&
      (!f.providers.length || f.providers.includes(e.providerId)) &&
      (f.status === "all" || e.status === f.status) &&
      Date.parse(e.eventTimestamp) >= cutoff &&
      (!q || `${e.title} ${e.locationName} ${e.country ?? ""}`.toLowerCase().includes(q)) &&
      (!f.area || e.country === f.area || e.region === f.area),
  );
}

/** Viewport filter; west > east means the box crosses the antimeridian. */
export function inBbox(e: DisasterEvent, [w, s, east, n]: number[]): boolean {
  if (e.latitude < s || e.latitude > n) return false;
  return w <= east ? e.longitude >= w && e.longitude <= east : e.longitude >= w || e.longitude <= east;
}

/** Distinct areas (country, else source region) by frequency, for the area filter. */
export function areaOptions(events: DisasterEvent[], max = 150): { area: string; count: number }[] {
  const m = new Map<string, number>();
  for (const e of events) {
    const a = e.country ?? e.region;
    if (a) m.set(a, (m.get(a) ?? 0) + 1);
  }
  return [...m].map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area)).slice(0, max);
}

export function sortEvents(events: DisasterEvent[], sort: "recent" | "severity" | "nearest", origin?: { lat: number; lon: number }): DisasterEvent[] {
  const out = [...events];
  if (sort === "severity")
    out.sort((a, b) => SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank || Date.parse(b.eventTimestamp) - Date.parse(a.eventTimestamp));
  else if (sort === "nearest" && origin) {
    const d = (e: DisasterEvent) => haversineKm(origin.lat, origin.lon, e.latitude, e.longitude);
    out.sort((a, b) => d(a) - d(b));
  } else out.sort((a, b) => Date.parse(b.eventTimestamp) - Date.parse(a.eventTimestamp));
  return out;
}
