import { afterEach, describe, expect, it, vi } from "vitest";
import { contentHash, fromRow, toRow } from "@/lib/db/rows";
import { areaOptions, inBbox, querySchema } from "@/lib/filters";
import { backoffSeconds } from "@/lib/ingest";
import { aggregateDetections, firmsConfig, getFireLayer, parseFirmsCsv } from "@/lib/providers/firms";
import { normalizeUsgs } from "@/lib/providers/usgs";
import { validateEvents } from "@/lib/validation";

const now = new Date("2026-11-29T05:00:00Z");
const quake = (over: Record<string, unknown> = {}) =>
  normalizeUsgs({
    id: "us9",
    geometry: { type: "Point", coordinates: [80.3, 13.1, 10] },
    properties: { mag: 4.6, place: "10 km E of Chennai, India", time: Date.parse("2026-11-29T04:00:00Z"), updated: Date.parse("2026-11-29T04:10:00Z"), url: "https://earthquake.usgs.gov/x", alert: null, status: "reviewed", type: "earthquake", title: "M 4.6 - Chennai", ...over },
  }, now)!;

const CSV = `latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight
-12.5,130.9,330.1,0.4,0.4,2026-11-29,0412,N20,VIIRS,n,2.0NRT,290.2,5.3,D
-12.6,130.95,345.2,0.4,0.4,2026-11-29,412,N20,VIIRS,h,2.0NRT,295.1,12.8,D
-12.6,130.95,999,0.4,0.4,bad-date,x,N20,VIIRS,h,2.0NRT,295.1,12.8,D
95,10,300,0.4,0.4,2026-11-29,0100,N20,VIIRS,l,2.0NRT,280,1,N
40.1,-120.2,310.5,0.5,0.5,2026-11-28,2359,N20,VIIRS,l,2.0NRT,285,,N`;

describe("FIRMS", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("parses CSV by header, skipping invalid rows", () => {
    const d = parseFirmsCsv(CSV);
    expect(d).toHaveLength(3);
    expect(d[0]).toMatchObject({ latitude: -12.5, longitude: 130.9, acquiredAt: "2026-11-29T04:12:00.000Z", confidence: "n", frp: 5.3, satellite: "N20" });
    expect(d[1].acquiredAt).toBe("2026-11-29T04:12:00.000Z"); // zero-padded time
    expect(d[2].frp).toBeUndefined();
  });
  it("rejects non-CSV responses (e.g. invalid key message)", () => {
    expect(() => parseFirmsCsv("Invalid MAP_KEY.")).toThrow(/Unexpected FIRMS response/);
  });
  it("aggregates detections into grid cells", () => {
    const cells = aggregateDetections(parseFirmsCsv(CSV), 1);
    expect(cells).toHaveLength(2);
    const au = cells.find((c) => c.geometry.coordinates[1] < 0)!;
    expect(au.properties).toMatchObject({ count: 2, maxFrp: 12.8, aggregated: true });
  });
  it("reports not configured without a key", () => {
    vi.stubEnv("FIRMS_MAP_KEY", "");
    expect(firmsConfig().configured).toBe(false);
  });
  it("fetches a rolling 24 h window by viewport at high zoom, never leaks the key in errors", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-29T06:00:00Z"), toFake: ["Date"] });
    vi.stubEnv("FIRMS_MAP_KEY", "secret-key-123");
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return new Response(CSV, { status: 200 }); }));
    const layer = await getFireLayer([130, -13, 131.5, -12], 9);
    expect(calls[0]).toContain("/VIIRS_NOAA20_NRT/130,-13,132,-12/2");
    expect(layer.features).toHaveLength(2);
    expect(layer.features[0].properties.aggregated).toBe(false);
    // 2026-11-28T23:59Z is within 24 h of 06:00Z; shift the clock and it drops out of a fresh fetch.
    vi.setSystemTime(new Date("2026-11-30T03:00:00Z"));
    const later = await getFireLayer([-121, 40, -119, 41], 9);
    expect(later.features).toHaveLength(0);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("Invalid MAP_KEY secret-key-123", { status: 400 })));
    const err = await getFireLayer([0, 0, 1, 1], 9).catch((e: Error) => e);
    expect((err as Error).message).toContain("***");
    expect((err as Error).message).not.toContain("secret-key-123");
    vi.useRealTimers();
  });
});

describe("ingestion backoff", () => {
  it("doubles per failure, capped at 1 hour", () => {
    expect(backoffSeconds(120, 1)).toBe(120);
    expect(backoffSeconds(120, 2)).toBe(240);
    expect(backoffSeconds(120, 3)).toBe(480);
    expect(backoffSeconds(120, 10)).toBe(3600);
    expect(backoffSeconds(7200, 3)).toBe(7200); // never shorter than the interval
  });
});

describe("row mapping", () => {
  it("round-trips an event through the DB row shape", () => {
    const e = quake();
    const row = { ...toRow(e), ingested_at: e.ingestedAt, also_reported_by: [] };
    const back = fromRow(row);
    expect(back).toMatchObject({ id: e.id, latitude: e.latitude, magnitude: e.magnitude, region: "India", severity: e.severity, eventTimestamp: e.eventTimestamp });
    expect(back.alsoReportedBy).toBeUndefined();
  });
  it("content hash ignores ingestion time but tracks source changes", () => {
    const a = quake();
    expect(contentHash({ ...a, ingestedAt: "2030-01-01T00:00:00.000Z" })).toBe(contentHash(a));
    expect(contentHash(quake({ mag: 5.1 }))).not.toBe(contentHash(a));
  });
});

describe("validation gate", () => {
  it("accepts normalized events and rejects malformed ones with reasons", () => {
    const good = quake();
    const bad = { ...quake(), id: "usgs:other", latitude: 200, sourceUrl: "ftp://x" };
    const { valid, rejected } = validateEvents([good, bad]);
    expect(valid).toEqual([good]);
    expect(rejected[0].reason).toMatch(/latitude/);
    expect(rejected[0].reason).toMatch(/sourceUrl/);
    expect(rejected[0].reason).toMatch(/providerId:providerEventId/);
  });
});

describe("viewport & area helpers", () => {
  it("bbox including antimeridian crossing", () => {
    const e = quake();
    expect(inBbox(e, [70, 0, 90, 20])).toBe(true);
    expect(inBbox(e, [90, 0, 100, 20])).toBe(false);
    expect(inBbox({ ...e, longitude: 179.5 }, [179, -20, -179, 20])).toBe(true);
    expect(inBbox({ ...e, longitude: -179.5 }, [179, -20, -179, 20])).toBe(true);
    expect(inBbox({ ...e, longitude: 0 }, [179, -20, -179, 20])).toBe(false);
  });
  it("area options prefer country then region, by frequency", () => {
    const a = quake();
    expect(areaOptions([a, a, { ...a, country: "Japan" }])).toEqual([{ area: "India", count: 2 }, { area: "Japan", count: 1 }]);
  });
  it("validates bbox and radius params", () => {
    expect(querySchema.safeParse({ bbox: "70,0,90,20" }).success).toBe(true);
    expect(querySchema.safeParse({ bbox: "179,-20,-179,20" }).success).toBe(true);
    expect(querySchema.safeParse({ bbox: "70,20,90,0" }).success).toBe(false);
    expect(querySchema.safeParse({ bbox: "1,2,3" }).success).toBe(false);
    expect(querySchema.safeParse({ radiusKm: "99999" }).success).toBe(false);
  });
});
