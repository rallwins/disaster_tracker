// Pure, dependency-light AI helpers (no network, no secrets) so they can be unit-tested directly.
import { z } from "zod";
import { HAZARD_META, type DisasterEvent, type HazardType, type Severity } from "../types";
import { HAZARD_VALUES, SEVERITY_VALUES, type Filters } from "../filters";

export const MAX_DESCRIPTION_CHARS = 2000;

/** Structured brief returned by the model. Lengths are enforced after parsing by clampBrief. */
export const BriefSchema = z.object({
  summary: z.string(),
  impact: z.string(),
  preparedness: z.array(z.string()),
  limitations: z.string(),
});
export type Brief = z.infer<typeof BriefSchema> & { generatedBy: string };

/** JSON Schema sent to the model so the brief arrives in this exact shape. */
export const BRIEF_JSON_SCHEMA = {
  type: "object" as const,
  properties: {
    summary: { type: "string" },
    impact: { type: "string" },
    preparedness: { type: "array", items: { type: "string" } },
    limitations: { type: "string" },
  },
  required: ["summary", "impact", "preparedness", "limitations"],
  additionalProperties: false,
};

export const BRIEF_LIMITS = { summary: 600, impact: 600, preparedness: 5, item: 200, limitations: 400 } as const;

export function clampBrief(b: z.infer<typeof BriefSchema>): z.infer<typeof BriefSchema> {
  const cut = (s: string, n: number) => s.trim().slice(0, n);
  return {
    summary: cut(b.summary, BRIEF_LIMITS.summary),
    impact: cut(b.impact, BRIEF_LIMITS.impact),
    preparedness: b.preparedness.map((p) => cut(p, BRIEF_LIMITS.item)).filter(Boolean).slice(0, BRIEF_LIMITS.preparedness),
    limitations: cut(b.limitations, BRIEF_LIMITS.limitations),
  };
}

/** Only the fields a brief needs; the model never sees raw provider payloads. */
export function recordForPrompt(e: DisasterEvent, providerName: string) {
  return {
    title: e.title,
    hazard: HAZARD_META[e.hazardType]?.label ?? e.hazardType,
    severity: e.severity,
    severityBasis: e.severityBasis,
    severityDetail: e.severityDetail ?? null,
    status: e.status,
    statusBasis: e.statusBasis,
    location: e.locationName,
    country: e.country ?? null,
    latitude: e.latitude,
    longitude: e.longitude,
    magnitude: e.magnitude ?? null,
    depthKm: e.depthKm ?? null,
    eventTimestamp: e.eventTimestamp,
    sourceUpdatedAt: e.sourceUpdatedAt,
    source: providerName,
    verification: e.verificationStatus,
    description: (e.description ?? "").slice(0, MAX_DESCRIPTION_CHARS),
  };
}

/** Tool the model fills in for natural-language search. Strict: every property is required. */
export const FILTER_TOOL_NAME = "set_incident_filters";
export const filterToolInputSchema = {
  type: "object" as const,
  properties: {
    hazards: { type: "array", items: { type: "string", enum: [...HAZARD_VALUES] } },
    severities: { type: "array", items: { type: "string", enum: [...SEVERITY_VALUES] } },
    status: { type: "string", enum: ["active", "resolved", "all"] },
    window: { type: "string", enum: ["24h", "7d", "all"] },
    keywords: { type: "string" },
  },
  required: ["hazards", "severities", "status", "window", "keywords"],
  additionalProperties: false,
};

export const FilterInputSchema = z.object({
  hazards: z.array(z.enum(HAZARD_VALUES)),
  severities: z.array(z.enum(SEVERITY_VALUES)),
  status: z.enum(["active", "resolved", "all"]),
  window: z.enum(["24h", "7d", "all"]),
  keywords: z.string(),
});

/** Converts validated tool input into the same Filters shape the UI already applies. */
export function toFilters(input: z.infer<typeof FilterInputSchema>): Filters {
  const keywords = input.keywords.trim().slice(0, 100);
  return {
    hazards: [...new Set(input.hazards)] as HazardType[],
    severities: [...new Set(input.severities)] as Severity[],
    providers: [],
    status: input.status,
    window: input.window,
    ...(keywords ? { q: keywords } : {}),
  };
}
