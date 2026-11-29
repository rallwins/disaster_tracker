import type { DisasterEvent } from "../types";
import { usgsSeverity } from "../severity";
import { fetchJson, type ProviderAdapter } from "./types";

// Archive (FDSN event web service): https://earthquake.usgs.gov/fdsnws/event/1/
export const USGS_FDSN = "https://earthquake.usgs.gov/fdsnws/event/1/query";

// Documented feed: https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
export const USGS_FEED = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson";

interface UsgsFeature {
  id: string;
  geometry: { type: "Point"; coordinates: [number, number, number?] };
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    updated: number;
    url: string;
    alert: string | null;
    status: string;
    type: string;
    title: string;
    tsunami?: number;
    felt?: number | null;
  };
}

const ACTIVE_WINDOW_MS = 24 * 3600 * 1000;

export function normalizeUsgs(f: UsgsFeature, ingestedAt: Date): DisasterEvent | null {
  const p = f.properties;
  const [lon, lat, depth] = f.geometry?.coordinates ?? [];
  if (p.type !== "earthquake" || typeof lat !== "number" || typeof lon !== "number" || !f.id || !Number.isFinite(p.time)) return null;
  const sev = usgsSeverity(p.alert, p.mag);
  const ageMs = ingestedAt.getTime() - p.time;
  const place = p.place ?? "Unknown location";
  return {
    id: `usgs:${f.id}`,
    providerId: "usgs",
    providerEventId: f.id,
    title: p.title || `M ${p.mag ?? "?"} - ${place}`,
    description:
      `Magnitude ${p.mag ?? "unknown"} earthquake ${place}` +
      (typeof depth === "number" ? ` at a depth of ${depth.toFixed(1)} km` : "") +
      (p.tsunami ? ". USGS flags this event as tsunami-relevant; check official tsunami warning centres." : "."),
    hazardType: "earthquake",
    severity: sev.severity,
    severityBasis: sev.basis,
    status: ageMs <= ACTIVE_WINDOW_MS ? "active" : "resolved",
    statusBasis: "Earthquakes are instantaneous; treated as active for 24 h after origin time",
    locationName: place,
    region: p.place ? p.place.split(", ").pop()?.trim() || undefined : undefined,
    latitude: lat,
    longitude: lon,
    magnitude: p.mag ?? undefined,
    depthKm: typeof depth === "number" ? depth : undefined,
    eventTimestamp: new Date(p.time).toISOString(),
    sourceUpdatedAt: new Date(p.updated || p.time).toISOString(),
    ingestedAt: ingestedAt.toISOString(),
    sourceUrl: p.url,
    verificationStatus: p.status === "reviewed" ? "provider_reported" : "preliminary",
    dataQuality: p.mag == null ? "partial" : "ok",
    raw: f,
  };
}

export const usgsAdapter: ProviderAdapter = {
  id: "usgs",
  name: "USGS Earthquake Hazards Program",
  homepage: "https://earthquake.usgs.gov/",
  hazards: ["earthquake"],
  async fetchEvents(ingestedAt) {
    const data = await fetchJson<{ features?: UsgsFeature[] }>(USGS_FEED, { revalidate: 60 });
    if (!Array.isArray(data.features)) throw new Error("USGS response missing features[]");
    return data.features.map((f) => normalizeUsgs(f, ingestedAt)).filter((e): e is DisasterEvent => e !== null);
  },
  async fetchHistory(range, ingestedAt) {
    if (range.hazards?.length && !range.hazards.includes("earthquake")) return [];
    const qs = new URLSearchParams({
      format: "geojson",
      starttime: range.from.toISOString(),
      endtime: range.to.toISOString(),
      minmagnitude: String(range.minMagnitude ?? 4.5),
      orderby: "time",
      limit: "2000",
    });
    const data = await fetchJson<{ features?: UsgsFeature[] }>(`${USGS_FDSN}?${qs}`, { revalidate: 3600, timeoutMs: 10000, retries: 1 });
    if (!Array.isArray(data.features)) throw new Error("USGS FDSN response missing features[]");
    return data.features.map((f) => normalizeUsgs(f, ingestedAt)).filter((e): e is DisasterEvent => e !== null);
  },
};
