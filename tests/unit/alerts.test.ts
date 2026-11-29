import { describe, expect, it } from "vitest";
import { ALERT_RADIUS_KM, nearbySevere, unseen } from "@/lib/alerts";
import type { DisasterEvent } from "@/lib/types";

const origin = { lat: 35.68, lon: 139.69 }; // Tokyo
const ev = (id: string, over: Partial<DisasterEvent> = {}): DisasterEvent =>
  ({ id, providerId: "gdacs", providerEventId: id, title: id, description: "", hazardType: "flood", severity: "high", severityBasis: "x", status: "active", statusBasis: "x", locationName: "x", latitude: origin.lat, longitude: origin.lon, eventTimestamp: "2026-11-28T00:00:00Z", sourceUpdatedAt: "2026-11-28T00:00:00Z", ingestedAt: "x", sourceUrl: "https://x", verificationStatus: "provider_reported", dataQuality: "ok", ...over }) as DisasterEvent;

describe("nearbySevere", () => {
  it("keeps only active critical or high incidents within 1000 km, nearest first", () => {
    const events = [
      ev("far", { latitude: 35.68, longitude: 139.69 + 20 }), // ~1,800 km east
      ev("near", { latitude: 35.68, longitude: 139.69 + 5 }), // ~470 km
      ev("closer", { latitude: 35.68 + 2, longitude: 139.69 }), // ~220 km
      ev("low", { severity: "low", latitude: origin.lat, longitude: origin.lon }),
      ev("resolved", { status: "resolved", latitude: origin.lat, longitude: origin.lon }),
      ev("critical", { severity: "critical", latitude: origin.lat + 3, longitude: origin.lon }),
    ];
    const r = nearbySevere(events, origin);
    expect(r.map((a) => a.event.id)).toEqual(["closer", "critical", "near"]);
    expect(r.every((a) => a.distanceKm <= ALERT_RADIUS_KM)).toBe(true);
  });

  it("includes an incident just inside 1000 km and excludes one just outside", () => {
    const degLat = 1000 / 111.2; // ~1000 km north, along a meridian
    const inside = ev("in", { latitude: origin.lat + degLat * 0.99, longitude: origin.lon });
    const outside = ev("out", { latitude: origin.lat + degLat * 1.02, longitude: origin.lon });
    expect(nearbySevere([inside, outside], origin).map((a) => a.event.id)).toEqual(["in"]);
  });

  it("returns nothing for an empty list", () => {
    expect(nearbySevere([], origin)).toEqual([]);
  });
});

describe("unseen", () => {
  it("drops alerts whose ids were already announced", () => {
    const alerts = nearbySevere([ev("a"), ev("b")], origin);
    expect(unseen(alerts, new Set(["a"])).map((a) => a.event.id)).toEqual(["b"]);
  });
});
