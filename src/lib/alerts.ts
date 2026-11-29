import { haversineKm } from "./dedupe";
import type { DisasterEvent } from "./types";

/** Alerts cover active incidents at these severities within this straight-line distance of the viewer. */
export const ALERT_RADIUS_KM = 1000;
export const ALERT_SEVERITIES: readonly string[] = ["critical", "high"];

export interface NearbyAlert {
  event: DisasterEvent;
  distanceKm: number;
}

/** Active, severe incidents within `radiusKm` of `origin`, nearest first. Pure: no browser APIs. */
export function nearbySevere(events: DisasterEvent[], origin: { lat: number; lon: number }, radiusKm = ALERT_RADIUS_KM): NearbyAlert[] {
  return events
    .filter((e) => e.status === "active" && ALERT_SEVERITIES.includes(e.severity))
    .map((event) => ({ event, distanceKm: haversineKm(origin.lat, origin.lon, event.latitude, event.longitude) }))
    .filter((a) => a.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export function unseen(alerts: NearbyAlert[], seen: Set<string>): NearbyAlert[] {
  return alerts.filter((a) => !seen.has(a.event.id));
}

const STORAGE_KEY = "dw-seen-alerts";
const MAX_REMEMBERED = 500;

/** Incident ids already announced on this device. Browser-only; storage failures are ignored. */
export function loadSeen(): Set<string> {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveSeen(ids: Iterable<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids].slice(-MAX_REMEMBERED)));
  } catch {
    // Private mode or blocked storage: alerts may repeat, which is safer than failing.
  }
}
