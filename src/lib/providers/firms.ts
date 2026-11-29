import "server-only";

// NASA FIRMS Area API (documented at https://firms.modaps.eosdis.nasa.gov/api/area/):
//   /api/area/csv/[MAP_KEY]/[SOURCE]/[AREA_COORDINATES|world]/[DAY_RANGE]
// MAP_KEY is server-side only. Detections are a map layer, not incidents: one
// "detection" is a satellite pixel with a thermal anomaly, not a confirmed wildfire.

export const FIRMS_BASE = "https://firms.modaps.eosdis.nasa.gov/api/area/csv";
// DAY_RANGE counts calendar days in UTC ending today, so 1 would mean "since 00:00 UTC".
// 2 days, then filtered to the last 24 h, gives a consistent rolling window.
const DAY_RANGE = 2;
const WINDOW_MS = 24 * 3600 * 1000;

export interface FireDetection {
  latitude: number;
  longitude: number;
  acquiredAt: string;
  confidence?: string;
  frp?: number;
  satellite?: string;
  instrument?: string;
  daynight?: string;
}

export function firmsConfig() {
  const key = process.env.FIRMS_MAP_KEY?.trim();
  return { configured: !!key, key, source: process.env.FIRMS_SOURCE?.trim() || "VIIRS_NOAA20_NRT" };
}

/** Parses FIRMS CSV by header name, so column order/extra columns don't matter. */
export function parseFirmsCsv(csv: string): FireDetection[] {
  const lines = csv.trim().split(/\r?\n/);
  if (!lines.length || !/^latitude,/.test(lines[0])) throw new Error(`Unexpected FIRMS response: ${lines[0]?.slice(0, 80) ?? "empty"}`);
  const head = lines[0].split(",");
  const col = (n: string) => head.indexOf(n);
  const [iLat, iLon, iDate, iTime, iConf, iFrp, iSat, iInst, iDn] =
    ["latitude", "longitude", "acq_date", "acq_time", "confidence", "frp", "satellite", "instrument", "daynight"].map(col);
  const out: FireDetection[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    const lat = Number(c[iLat]), lon = Number(c[iLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const t = (c[iTime] ?? "").padStart(4, "0");
    const acquired = new Date(`${c[iDate]}T${t.slice(0, 2)}:${t.slice(2, 4)}:00Z`);
    if (Number.isNaN(acquired.getTime())) continue;
    out.push({
      latitude: lat,
      longitude: lon,
      acquiredAt: acquired.toISOString(),
      confidence: iConf >= 0 ? c[iConf] : undefined,
      frp: iFrp >= 0 && c[iFrp] !== "" ? Number(c[iFrp]) : undefined,
      satellite: iSat >= 0 ? c[iSat] : undefined,
      instrument: iInst >= 0 ? c[iInst] : undefined,
      daynight: iDn >= 0 ? c[iDn] : undefined,
    });
  }
  return out;
}

/** Grid aggregation for low zoom levels: one feature per cell with a detection count. */
export function aggregateDetections(dets: FireDetection[], cellDeg: number) {
  const cells = new Map<string, { lat: number; lon: number; count: number; maxFrp: number }>();
  for (const d of dets) {
    const cy = Math.floor(d.latitude / cellDeg), cx = Math.floor(d.longitude / cellDeg);
    const k = `${cy}:${cx}`;
    const c = cells.get(k) ?? { lat: (cy + 0.5) * cellDeg, lon: (cx + 0.5) * cellDeg, count: 0, maxFrp: 0 };
    c.count++;
    c.maxFrp = Math.max(c.maxFrp, d.frp ?? 0);
    cells.set(k, c);
  }
  return [...cells.values()].map((c) => ({
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: [c.lon, c.lat] },
    properties: { count: c.count, maxFrp: Math.round(c.maxFrp * 10) / 10, aggregated: true },
  }));
}

// --- per-instance cache (FIRMS world CSVs are too large for Next's fetch cache)
const TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { at: number; dets: FireDetection[] }>();
export const firmsHealth: { lastSuccessAt?: string; lastError?: string; lastAttemptAt?: string; lastCount?: number } = {};

async function fetchArea(area: string): Promise<FireDetection[]> {
  const { key, source } = firmsConfig();
  if (!key) throw new Error("FIRMS_MAP_KEY is not configured");
  const hit = cache.get(area);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.dets;
  firmsHealth.lastAttemptAt = new Date().toISOString();
  try {
    const res = await fetch(`${FIRMS_BASE}/${encodeURIComponent(key)}/${source}/${area}/${DAY_RANGE}`, { cache: "no-store", signal: AbortSignal.timeout(25000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`FIRMS HTTP ${res.status}: ${text.slice(0, 80)}`);
    const cutoff = Date.now() - WINDOW_MS;
    const dets = parseFirmsCsv(text).filter((d) => Date.parse(d.acquiredAt) >= cutoff);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
    cache.set(area, { at: Date.now(), dets });
    Object.assign(firmsHealth, { lastSuccessAt: new Date().toISOString(), lastError: undefined, lastCount: dets.length });
    return dets;
  } catch (e) {
    // Never echo the key back in errors.
    firmsHealth.lastError = (e instanceof Error ? e.message : "FIRMS request failed").replaceAll(key, "***");
    throw new Error(firmsHealth.lastError);
  }
}

/** bbox = [west, south, east, north]. Low zoom → aggregated cells from the world file; high zoom → points in the viewport. */
export async function getFireLayer(bbox: [number, number, number, number], zoom: number) {
  const [w, s, e, n] = bbox;
  const crosses = w > e;
  const useWorld = zoom < 5 || crosses;
  const area = useWorld ? "world" : [Math.floor(w), Math.floor(s), Math.ceil(e), Math.ceil(n)].map((v, i) => Math.max(i % 2 ? -90 : -180, Math.min(i % 2 ? 90 : 180, v))).join(",");
  const all = await fetchArea(area);
  const inView = all.filter((d) => d.latitude >= s && d.latitude <= n && (crosses ? d.longitude >= w || d.longitude <= e : d.longitude >= w && d.longitude <= e));
  const cell = zoom < 3 ? 2 : zoom < 5 ? 1 : zoom < 8 ? 0.25 : 0;
  const features = cell
    ? aggregateDetections(inView, cell)
    : inView.slice(0, 5000).map((d) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [d.longitude, d.latitude] },
        properties: { count: 1, maxFrp: d.frp ?? 0, aggregated: false, acquiredAt: d.acquiredAt, confidence: d.confidence ?? "", satellite: d.satellite ?? "" },
      }));
  return { type: "FeatureCollection" as const, features, meta: { detections: inView.length, window: "last 24 hours", aggregatedCellDeg: cell || null, source: firmsConfig().source, truncated: !cell && inView.length > 5000 } };
}
