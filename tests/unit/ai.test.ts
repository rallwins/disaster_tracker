import { describe, expect, it } from "vitest";
import { BRIEF_LIMITS, FilterInputSchema, MAX_DESCRIPTION_CHARS, clampBrief, filterToolInputSchema, recordForPrompt, toFilters } from "@/lib/ai/schemas";
import type { DisasterEvent } from "@/lib/types";

const event = (over: Partial<DisasterEvent> = {}): DisasterEvent => ({
  id: "usgs:x1",
  providerId: "usgs",
  providerEventId: "x1",
  title: "M 5.1 - 10 km N of Somewhere",
  description: "d".repeat(5000),
  hazardType: "earthquake",
  severity: "moderate",
  severityBasis: "magnitude",
  status: "resolved",
  statusBasis: "feed",
  locationName: "Somewhere",
  latitude: 1,
  longitude: 2,
  eventTimestamp: "2026-11-28T00:00:00Z",
  sourceUpdatedAt: "2026-11-28T00:10:00Z",
  ingestedAt: "2026-11-28T00:11:00Z",
  sourceUrl: "https://earthquake.usgs.gov/",
  verificationStatus: "official",
  dataQuality: "ok",
  raw: { secret: "should-not-leave-the-server" },
  ...over,
});

describe("AI brief prompt record", () => {
  it("caps description length and never includes the raw provider payload", () => {
    const rec = recordForPrompt(event(), "USGS");
    expect(rec.description.length).toBe(MAX_DESCRIPTION_CHARS);
    expect(JSON.stringify(rec)).not.toContain("should-not-leave-the-server");
    expect(rec.source).toBe("USGS");
  });

  it("clamps model output to the configured limits", () => {
    const out = clampBrief({
      summary: "s".repeat(1000),
      impact: "i".repeat(1000),
      preparedness: Array.from({ length: 9 }, (_, i) => `step ${i} ` + "p".repeat(400)),
      limitations: "l".repeat(900),
    });
    expect(out.summary.length).toBe(BRIEF_LIMITS.summary);
    expect(out.impact.length).toBe(BRIEF_LIMITS.impact);
    expect(out.preparedness).toHaveLength(BRIEF_LIMITS.preparedness);
    expect(out.preparedness[0].length).toBe(BRIEF_LIMITS.item);
    expect(out.limitations.length).toBe(BRIEF_LIMITS.limitations);
  });

  it("drops empty preparedness items", () => {
    const out = clampBrief({ summary: "a", impact: "b", preparedness: ["  ", "Keep water"], limitations: "" });
    expect(out.preparedness).toEqual(["Keep water"]);
  });
});

describe("natural-language filter interpretation", () => {
  it("accepts a well-formed tool input and maps it to app filters", () => {
    const parsed = FilterInputSchema.parse({
      hazards: ["earthquake", "earthquake", "wildfire"],
      severities: ["critical"],
      status: "active",
      window: "24h",
      keywords: "  Chile  ",
    });
    expect(toFilters(parsed)).toEqual({
      hazards: ["earthquake", "wildfire"],
      severities: ["critical"],
      providers: [],
      status: "active",
      window: "24h",
      q: "Chile",
    });
  });

  it("rejects values outside the app's enums rather than passing them through", () => {
    expect(FilterInputSchema.safeParse({ hazards: ["meteor"], severities: [], status: "all", window: "all", keywords: "" }).success).toBe(false);
    expect(FilterInputSchema.safeParse({ hazards: [], severities: [], status: "maybe", window: "all", keywords: "" }).success).toBe(false);
  });

  it("declares every tool property as required, as strict tool use needs", () => {
    const props = Object.keys(filterToolInputSchema.properties);
    expect([...filterToolInputSchema.required].sort()).toEqual([...props].sort());
    expect(filterToolInputSchema.additionalProperties).toBe(false);
  });

  it("omits the query when keywords are blank", () => {
    const f = toFilters({ hazards: [], severities: [], status: "all", window: "all", keywords: "   " });
    expect("q" in f).toBe(false);
  });
});
