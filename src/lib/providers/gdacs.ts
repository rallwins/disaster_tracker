import type { DisasterEvent, HazardType } from "../types";
import { gdacsSeverity } from "../severity";
import { fetchJson, isoDate, type ProviderAdapter } from "./types";

// Public GDACS API (no key): https://www.gdacs.org/gdacsapi/swagger/index.html
export const GDACS_FEED = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP";
export const GDACS_SEARCH = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH";
const MAX_HISTORY_PAGES = 5; // 100 events per page

const TYPE_MAP: Record<string, HazardType> = {
  EQ: "earthquake",
  TC: "tropical_cyclone",
  FL: "flood",
  VO: "volcano",
  DR: "drought",
  WF: "wildfire",
  TS: "tsunami",
};

interface GdacsFeature {
  geometry: { type: string; coordinates: [number, number] };
  properties: {
    eventtype: string;
    eventid: number;
    episodeid?: number;
    name?: string;
    description?: string;
    htmldescription?: string;
    alertlevel?: string;
    iscurrent?: string;
    country?: string;
    fromdate?: string;
    todate?: string;
    datemodified?: string;
    source?: string;
    url?: { report?: string };
    severitydata?: { severity?: number; severitytext?: string; severityunit?: string };
  };
}

/** GDACS timestamps are UTC without a zone suffix. */
function utcIso(s?: string): string | undefined {
  if (!s) return undefined;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function normalizeGdacs(f: GdacsFeature, ingestedAt: Date): DisasterEvent | null {
  const p = f.properties;
  const coords = f.geometry?.coordinates;
  if (!p || f.geometry?.type !== "Point" || !coords || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return null;
  const eventTs = utcIso(p.fromdate);
  if (!eventTs) return null;
  const hazard = TYPE_MAP[p.eventtype] ?? "other";
  const sev = gdacsSeverity(p.alertlevel);
  const sd = p.severitydata;
  const isQuake = hazard === "earthquake" && sd?.severityunit === "M";
  const depth = /Depth:\s*([\d.]+)\s*km/i.exec(sd?.severitytext ?? "")?.[1];
  const id = `${p.eventtype}-${p.eventid}`;
  return {
    id: `gdacs:${id}`,
    providerId: "gdacs",
    providerEventId: id,
    title: p.name || p.description || `${p.eventtype} event ${p.eventid}`,
    description: (p.htmldescription || p.description || p.name || "").replace(/<[^>]+>/g, "").trim() +
      (sd?.severitytext ? ` Source severity: ${sd.severitytext.trim()}.` : ""),
    hazardType: hazard,
    severity: sev.severity,
    severityBasis: sev.basis,
    severityDetail: sd?.severitytext?.trim() || undefined,
    status: p.iscurrent === "true" ? "active" : p.iscurrent === "false" ? "resolved" : "unknown",
    statusBasis: 'GDACS "iscurrent" flag',
    country: p.country || undefined,
    locationName: p.country || "Unknown location",
    latitude: coords[1],
    longitude: coords[0],
    magnitude: isQuake ? sd?.severity : undefined,
    depthKm: depth ? Number(depth) : undefined,
    eventTimestamp: eventTs,
    sourceUpdatedAt: utcIso(p.datemodified) ?? eventTs,
    ingestedAt: ingestedAt.toISOString(),
    sourceUrl: p.url?.report ?? "https://www.gdacs.org/",
    verificationStatus: "provider_reported",
    dataQuality: p.country ? "ok" : "partial",
    raw: f,
  };
}

export const gdacsAdapter: ProviderAdapter = {
  id: "gdacs",
  name: "GDACS (UN / European Commission)",
  homepage: "https://www.gdacs.org/",
  hazards: ["earthquake", "tropical_cyclone", "flood", "volcano", "drought", "wildfire", "tsunami"],
  async fetchEvents(ingestedAt) {
    const data = await fetchJson<{ features?: GdacsFeature[] }>(GDACS_FEED, { revalidate: 120 });
    if (!Array.isArray(data.features)) throw new Error("GDACS response missing features[]");
    return data.features.map((f) => normalizeGdacs(f, ingestedAt)).filter((e): e is DisasterEvent => e !== null);
  },
  async fetchHistory(range, ingestedAt) {
    const codes = Object.entries(TYPE_MAP).filter(([, h]) => !range.hazards?.length || range.hazards.includes(h)).map(([c]) => c);
    if (!codes.length) return [];
    const out: DisasterEvent[] = [];
    for (let page = 1; page <= MAX_HISTORY_PAGES; page++) {
      const qs = new URLSearchParams({
        eventlist: codes.join(";"),
        fromDate: isoDate(range.from),
        toDate: isoDate(range.to),
        alertlevel: "Green;Orange;Red",
        pagenumber: String(page),
      });
      const data = await fetchJson<{ features?: GdacsFeature[] }>(`${GDACS_SEARCH}?${qs}`, { revalidate: 3600, timeoutMs: 10000, retries: 1 });
      const feats = Array.isArray(data.features) ? data.features : [];
      out.push(...feats.map((f) => normalizeGdacs(f, ingestedAt)).filter((e): e is DisasterEvent => e !== null));
      if (feats.length < 100) break;
    }
    // SEARCH can return events that began before the range; keep only events starting inside it.
    return out.filter((e) => {
      const t = Date.parse(e.eventTimestamp);
      return t >= range.from.getTime() && t <= range.to.getTime();
    });
  },
};
