import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { beforeAll, describe, expect, it } from "vitest";
import { toRow } from "@/lib/db/rows";
import { normalizeGdacs } from "@/lib/providers/gdacs";
import { normalizeUsgs } from "@/lib/providers/usgs";
import type { DisasterEvent } from "@/lib/types";

// Runs the real Supabase migrations against embedded Postgres + PostGIS.
let db: PGlite;
const root = path.resolve(__dirname, "../..");
const now = new Date();
const minsAgo = (m: number) => new Date(now.getTime() - m * 60000);

function usgs(id: string, lat: number, lon: number, mag: number, at: Date, over: Record<string, unknown> = {}): DisasterEvent {
  return normalizeUsgs(
    {
      id,
      geometry: { type: "Point", coordinates: [lon, lat, 10] },
      properties: { mag, place: `Somewhere, Testland`, time: at.getTime(), updated: at.getTime(), url: `https://earthquake.usgs.gov/${id}`, alert: null, status: "reviewed", type: "earthquake", title: `M ${mag} - Test ${id}`, ...over },
    },
    now,
  )!;
}
function gdacs(eventid: number, type: string, lat: number, lon: number, at: Date, over: Record<string, unknown> = {}): DisasterEvent {
  return normalizeGdacs(
    {
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: {
        eventtype: type, eventid, name: `${type} ${eventid}`, alertlevel: "Green", iscurrent: "true", country: "Testland",
        fromdate: at.toISOString().slice(0, 19), datemodified: at.toISOString().slice(0, 19), url: { report: `https://www.gdacs.org/r/${eventid}` },
        severitydata: type === "EQ" ? { severity: 5.1, severitytext: "Magnitude 5.1M, Depth:10km", severityunit: "M" } : {},
        ...over,
      },
    },
    now,
  )!;
}
const ingest = async (events: DisasterEvent[]) =>
  (await db.query<{ r: { inserted: number; updated: number; unchanged: number } }>("select ingest_events($1::jsonb) r", [JSON.stringify(events.map(toRow))])).rows[0].r;
const search = async (args: string, params: unknown[] = []) =>
  (await db.query<{ event: Record<string, unknown>; distance_km: number | null; total_count: number }>(`select * from search_disasters(${args})`, params)).rows;

beforeAll(async () => {
  db = await PGlite.create({ extensions: { postgis } });
  await db.exec(readFileSync(path.join(root, "tests/db/supabase-bootstrap.sql"), "utf8"));
  for (const f of readdirSync(path.join(root, "supabase/migrations")).sort())
    await db.exec(readFileSync(path.join(root, "supabase/migrations", f), "utf8"));
}, 60000);

describe("ingest_events", () => {
  it("inserts, skips unchanged, updates changed rows and records history", async () => {
    const a = usgs("t1", 10, 20, 4.2, minsAgo(30));
    expect(await ingest([a])).toEqual({ inserted: 1, updated: 0, unchanged: 0 });
    expect(await ingest([a])).toEqual({ inserted: 0, updated: 0, unchanged: 1 });

    await db.query("update disaster_events set ai_summary = 'cached' where id = $1", [a.id]);
    const a2 = usgs("t1", 10, 20, 6.3, minsAgo(30), { updated: minsAgo(5).getTime() });
    expect(await ingest([a2])).toEqual({ inserted: 0, updated: 1, unchanged: 0 });

    const row = (await db.query<{ severity: string; ai_summary: string | null; ingested_at: Date; updated_at: Date }>("select * from disaster_events where id = $1", [a.id])).rows[0];
    expect(row.severity).toBe("high");
    expect(row.ai_summary).toBeNull(); // cached AI text invalidated by source change
    const hist = (await db.query<{ change_type: string; changed_fields: string[] }>("select change_type, changed_fields from disaster_event_history where event_id = $1 order by id", [a.id])).rows;
    expect(hist.map((h) => h.change_type)).toEqual(["created", "updated"]);
    expect(hist[1].changed_fields).toEqual(expect.arrayContaining(["severity", "magnitude"]));
  });

  it("enforces data constraints", async () => {
    const bad = { ...toRow(usgs("t-bad", 10, 20, 3, minsAgo(10))), latitude: 123 };
    await expect(db.query("select ingest_events($1::jsonb)", [JSON.stringify([bad])])).rejects.toThrow(/check constraint/);
    const badUrl = { ...toRow(usgs("t-bad2", 10, 20, 3, minsAgo(10))), source_url: "javascript:alert(1)" };
    await expect(db.query("select ingest_events($1::jsonb)", [JSON.stringify([badUrl])])).rejects.toThrow(/check constraint/);
  });
});

describe("cross-provider dedup", () => {
  it("links a GDACS quake to the matching USGS quake, in either arrival order", async () => {
    await ingest([usgs("d1", -35.95, 178.41, 5.0, minsAgo(60))]);
    await ingest([gdacs(9001, "EQ", -35.96, 178.42, minsAgo(58))]);
    // reverse order: GDACS first
    await ingest([gdacs(9002, "EQ", 35.0, 139.0, minsAgo(120))]);
    await ingest([usgs("d2", 35.01, 139.01, 5.2, minsAgo(121))]);
    const dups = (await db.query<{ id: string; duplicate_of: string }>("select id, duplicate_of from disaster_events where provider_id = 'gdacs' and hazard_type = 'earthquake' order by id")).rows;
    expect(dups).toEqual([
      { id: "gdacs:EQ-9001", duplicate_of: "usgs:d1" },
      { id: "gdacs:EQ-9002", duplicate_of: "usgs:d2" },
    ]);
    const rows = await search("p_hazards => '{earthquake}'");
    expect(rows.find((r) => r.event.id === "gdacs:EQ-9001")).toBeUndefined();
    const primary = rows.find((r) => r.event.id === "usgs:d1")!;
    expect((primary.event.also_reported_by as { providerId: string }[])[0].providerId).toBe("gdacs");
  });

  it("does not link distant quakes", async () => {
    await ingest([gdacs(9003, "EQ", 0, 0, minsAgo(10))]);
    const r = (await db.query<{ duplicate_of: string | null }>("select duplicate_of from disaster_events where id = 'gdacs:EQ-9003'")).rows[0];
    expect(r.duplicate_of).toBeNull();
  });
});

describe("resolve_missing_events", () => {
  it("resolves active events no longer listed by the provider", async () => {
    await ingest([gdacs(7001, "FL", 5, 5, minsAgo(100)), gdacs(7002, "FL", 6, 6, minsAgo(100))]);
    const n = (await db.query<{ n: number }>("select resolve_missing_events('gdacs', $1) n", [["gdacs:FL-7001", "gdacs:EQ-9001", "gdacs:EQ-9002", "gdacs:EQ-9003"]])).rows[0].n;
    expect(n).toBe(1);
    const r = (await db.query<{ status: string; status_basis: string }>("select status, status_basis from disaster_events where id = 'gdacs:FL-7002'")).rows[0];
    expect(r.status).toBe("resolved");
    const h = (await db.query<{ changed_fields: string[] }>("select changed_fields from disaster_event_history where event_id = 'gdacs:FL-7002' and change_type = 'updated'")).rows;
    expect(h[0].changed_fields).toContain("status");
  });
});

describe("search_disasters", () => {
  beforeAll(async () => {
    await ingest([
      usgs("s-fiji-w", -17, 179.5, 4.6, minsAgo(15)),
      usgs("s-fiji-e", -17, -179.5, 4.7, minsAgo(16)),
      usgs("s-chennai", 13.1, 80.3, 3.0, minsAgo(17)),
      gdacs(5001, "WF", -25, 135, minsAgo(18)),
    ]);
  });
  it("filters by hazard and severity, with total count and pagination", async () => {
    const all = await search("p_hazards => '{earthquake}', p_limit => 2");
    expect(all).toHaveLength(2);
    expect(Number(all[0].total_count)).toBeGreaterThan(2);
    const wf = await search("p_hazards => '{wildfire}'");
    expect(wf.map((r) => r.event.id)).toEqual(["gdacs:WF-5001"]);
    expect(wf[0].event).not.toHaveProperty("raw_payload");
    const high = await search("p_severities => '{high}'");
    expect(high.map((r) => r.event.id)).toEqual(["usgs:t1"]);
  });
  it("supports antimeridian-crossing bounding boxes", async () => {
    const ids = (await search("p_bbox => array[179, -20, -179, -10]::float8[]")).map((r) => r.event.id).sort();
    expect(ids).toEqual(["usgs:s-fiji-e", "usgs:s-fiji-w"]);
  });
  it("sorts by distance with a radius", async () => {
    const r = await search("p_lat => 13.08, p_lon => 80.27, p_radius_km => 100, p_sort => 'nearest'");
    expect(r.map((x) => x.event.id)).toEqual(["usgs:s-chennai"]);
    expect(r[0].distance_km).toBeLessThan(10);
  });
  it("text and area search", async () => {
    expect((await search("p_q => 'WF 5001'")).length).toBe(1);
    expect((await search("p_area => 'Testland', p_providers => '{gdacs}'")).length).toBeGreaterThan(0);
  });
});

describe("statistics", () => {
  it("aggregates non-duplicate events", async () => {
    const s = (await db.query<{ s: { total: number; byProvider: Record<string, number>; bySeverity: Record<string, number> } }>("select disaster_statistics() s")).rows[0].s;
    const total = Number((await db.query<{ n: number }>("select count(*)::int n from disaster_events where duplicate_of is null")).rows[0].n);
    expect(s.total).toBe(total);
    expect(s.byProvider.usgs).toBeGreaterThan(0);
  });
});

describe("row-level security", () => {
  it("anon can read published data but cannot write or run ingestion", async () => {
    await db.exec("set role anon");
    try {
      expect(Number((await db.query<{ n: number }>("select count(*)::int n from disaster_events")).rows[0].n)).toBeGreaterThan(0);
      expect((await db.query("select * from search_disasters(p_limit => 1)")).rows).toHaveLength(1);
      expect((await db.query("select * from ingestion_runs")).rows).toHaveLength(0);
      expect((await db.query("select * from audit_log")).rows).toHaveLength(0);
      await expect(db.query("delete from disaster_events")).resolves.toMatchObject({ affectedRows: 0 });
      await expect(db.query("update providers set enabled = false")).resolves.toMatchObject({ affectedRows: 0 });
      await expect(db.query("insert into providers (id, name) values ('evil', 'x')")).rejects.toThrow(/row-level security/);
      await expect(db.query("select ingest_events('[]'::jsonb)")).rejects.toThrow(/permission denied/);
      await expect(db.query("select resolve_missing_events('usgs', '{}')")).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
  });

  it("audits provider configuration changes but not health updates", async () => {
    await db.query("update providers set last_success_at = now() where id = 'usgs'");
    await db.query("update providers set poll_interval_seconds = 180 where id = 'usgs'");
    const rows = (await db.query<{ action: string; entity_id: string }>("select action, entity_id from audit_log where entity = 'providers'")).rows;
    expect(rows).toEqual([{ action: "update", entity_id: "usgs" }]);
  });
});
