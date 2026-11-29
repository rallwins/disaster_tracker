import { z } from "zod";
import { HAZARD_VALUES, SEVERITY_VALUES } from "./filters";
import type { DisasterEvent } from "./types";

const iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "invalid timestamp");

/** Gate between provider normalization and storage: anything failing is counted and dropped, never patched up. */
export const disasterEventSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+:.{1,200}$/),
  providerId: z.string().regex(/^[a-z0-9_]{2,32}$/),
  providerEventId: z.string().min(1).max(200),
  title: z.string().min(1).max(500),
  description: z.string().max(10000),
  hazardType: z.enum(HAZARD_VALUES),
  severity: z.enum(SEVERITY_VALUES),
  severityBasis: z.string().min(1),
  status: z.enum(["active", "resolved", "unknown"]),
  statusBasis: z.string().min(1),
  locationName: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  magnitude: z.number().finite().optional(),
  depthKm: z.number().finite().optional(),
  eventTimestamp: iso,
  sourceUpdatedAt: iso,
  ingestedAt: iso,
  sourceUrl: z.string().url().regex(/^https?:\/\//),
  verificationStatus: z.enum(["official", "provider_reported", "preliminary"]),
  dataQuality: z.enum(["ok", "partial"]),
}).refine((e) => e.id === `${e.providerId}:${e.providerEventId}`, "id must be providerId:providerEventId");

export function validateEvents(events: DisasterEvent[]): { valid: DisasterEvent[]; rejected: { id: string; reason: string }[] } {
  const valid: DisasterEvent[] = [];
  const rejected: { id: string; reason: string }[] = [];
  for (const e of events) {
    const r = disasterEventSchema.safeParse(e);
    if (r.success) valid.push(e);
    else rejected.push({ id: e?.id ?? "?", reason: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  }
  return { valid, rejected };
}
