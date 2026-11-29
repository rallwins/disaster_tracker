import { describe, expect, it } from "vitest";
import { dedupeEvents } from "@/lib/dedupe";
import { applyFilters, EMPTY_FILTERS, querySchema, sortEvents } from "@/lib/filters";
import { normalizeGdacs } from "@/lib/providers/gdacs";
import { normalizeUsgs } from "@/lib/providers/usgs";
import { gdacsSeverity, usgsSeverity } from "@/lib/severity";

const now = new Date("2026-11-29T05:00:00Z");

const usgsFeature = (over: Record<string, unknown> = {}, coords: [number, number, number] = [178.4, -35.9, 10]) => ({
  id: "us1",
  geometry: { type: "Point" as const, coordinates: coords },
  properties: { mag: 5.1, place: "off N. Island, N.Z.", time: Date.parse("2026-11-29T02:27:55Z"), updated: Date.parse("2026-11-29T02:50:00Z"), url: "https://earthquake.usgs.gov/x", alert: null, status: "reviewed", type: "earthquake", title: "M 5.1 - N.Z.", ...over },
});

const gdacsFeature = (over: Record<string, unknown> = {}) => ({
  geometry: { type: "Point", coordinates: [178.4101, -35.9585] as [number, number] },
  properties: {
    eventtype: "EQ", eventid: 1579874, name: "Earthquake in N.Z.", alertlevel: "Green", iscurrent: "true", country: "N.Z.",
    fromdate: "2026-11-29T02:27:59", datemodified: "2026-11-29T02:47:09", url: { report: "https://www.gdacs.org/report" },
    severitydata: { severity: 5.1, severitytext: "Magnitude 5.1M, Depth:10km", severityunit: "M" }, ...over,
  },
});

describe("severity mapping", () => {
  it("prefers PAGER alert", () => expect(usgsSeverity("orange", 4)).toMatchObject({ severity: "high" }));
  it("falls back to documented magnitude rule", () => {
    expect(usgsSeverity(null, 7.2).severity).toBe("critical");
    expect(usgsSeverity(null, 6.1).severity).toBe("high");
    expect(usgsSeverity(null, 5.0).severity).toBe("moderate");
    expect(usgsSeverity(null, 3).severity).toBe("low");
  });
  it("does not invent severity without data", () => expect(usgsSeverity(null, null).severity).toBe("unknown"));
  it("maps GDACS levels", () => {
    expect(gdacsSeverity("Red").severity).toBe("critical");
    expect(gdacsSeverity("Orange").severity).toBe("high");
    expect(gdacsSeverity("Green").severity).toBe("low");
    expect(gdacsSeverity(undefined).severity).toBe("unknown");
  });
});

describe("USGS adapter", () => {
  it("normalizes with provenance", () => {
    const e = normalizeUsgs(usgsFeature(), now)!;
    expect(e).toMatchObject({ id: "usgs:us1", providerId: "usgs", hazardType: "earthquake", latitude: -35.9, longitude: 178.4, depthKm: 10, status: "active", verificationStatus: "provider_reported" });
    expect(e.ingestedAt).toBe(now.toISOString());
    expect(e.raw).toBeDefined();
  });
  it("skips non-earthquakes and bad geometry", () => {
    expect(normalizeUsgs(usgsFeature({ type: "quarry blast" }), now)).toBeNull();
    expect(normalizeUsgs({ ...usgsFeature(), geometry: { type: "Point", coordinates: [] as unknown as [number, number, number] } }, now)).toBeNull();
  });
  it("marks automatic solutions preliminary and old events resolved", () => {
    const e = normalizeUsgs(usgsFeature({ status: "automatic", time: Date.parse("2026-11-25T00:00:00Z") }), now)!;
    expect(e.verificationStatus).toBe("preliminary");
    expect(e.status).toBe("resolved");
  });
});

describe("GDACS adapter", () => {
  it("normalizes quake with UTC timestamps, magnitude and depth", () => {
    const e = normalizeGdacs(gdacsFeature(), now)!;
    expect(e).toMatchObject({ id: "gdacs:EQ-1579874", hazardType: "earthquake", magnitude: 5.1, depthKm: 10, severity: "low", status: "active" });
    expect(e.eventTimestamp).toBe("2026-11-29T02:27:59.000Z");
  });
  it("maps unknown event types to other and rejects bad data", () => {
    expect(normalizeGdacs(gdacsFeature({ eventtype: "ZZ" }), now)!.hazardType).toBe("other");
    expect(normalizeGdacs(gdacsFeature({ fromdate: "garbage" }), now)).toBeNull();
  });
});

describe("deduplication", () => {
  it("folds a matching GDACS quake into the USGS record", () => {
    const u = normalizeUsgs(usgsFeature(), now)!;
    const g = normalizeGdacs(gdacsFeature(), now)!;
    const out = dedupeEvents([u, g]);
    expect(out).toHaveLength(1);
    expect(out[0].providerId).toBe("usgs");
    expect(out[0].alsoReportedBy?.[0].providerId).toBe("gdacs");
  });
  it("keeps distant or non-matching events", () => {
    const u = normalizeUsgs(usgsFeature({}, [10, 10, 5]), now)!;
    const g = normalizeGdacs(gdacsFeature(), now)!;
    expect(dedupeEvents([u, g])).toHaveLength(2);
  });
  it("collapses identical ids", () => {
    const u = normalizeUsgs(usgsFeature(), now)!;
    expect(dedupeEvents([u, u])).toHaveLength(1);
  });
});

describe("filters & validation", () => {
  const evs = [normalizeUsgs(usgsFeature(), now)!, normalizeGdacs(gdacsFeature({ eventtype: "WF", eventid: 9, country: "Australia", name: "Forest fires in Australia", severitydata: {} }), now)!];
  it("filters by hazard, severity, text", () => {
    expect(applyFilters(evs, { ...EMPTY_FILTERS, hazards: ["wildfire"] })).toHaveLength(1);
    expect(applyFilters(evs, { ...EMPTY_FILTERS, severities: ["high"] })).toHaveLength(0);
    expect(applyFilters(evs, { ...EMPTY_FILTERS, q: "austral" })).toHaveLength(1);
  });
  it("filters by time window", () => {
    expect(applyFilters(evs, { ...EMPTY_FILTERS, window: "24h" }, Date.parse("2026-12-10T00:00:00Z"))).toHaveLength(0);
  });
  it("sorts by severity", () => {
    const hi = { ...evs[0], severity: "critical" as const };
    expect(sortEvents([evs[1], hi], "severity")[0].severity).toBe("critical");
  });
  it("validates API query", () => {
    expect(querySchema.safeParse({ hazards: "earthquake,flood", limit: "50" }).success).toBe(true);
    expect(querySchema.safeParse({ hazards: "nonsense" }).success).toBe(false);
    expect(querySchema.safeParse({ limit: "99999" }).success).toBe(false);
    expect(querySchema.safeParse({ lat: "95" }).success).toBe(false);
  });
});
