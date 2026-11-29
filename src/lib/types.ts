export type HazardType =
  | "earthquake"
  | "flood"
  | "tropical_cyclone"
  | "hurricane_typhoon"
  | "wildfire"
  | "volcano"
  | "landslide"
  | "tsunami"
  | "severe_weather"
  | "tornado"
  | "drought"
  | "extreme_heat"
  | "extreme_cold"
  | "nuclear_accident"
  | "other";

export type Severity = "critical" | "high" | "moderate" | "low" | "unknown";
export type IncidentStatus = "active" | "resolved" | "unknown";
export type VerificationStatus = "official" | "provider_reported" | "preliminary";

export interface DisasterEvent {
  id: string;
  providerId: string;
  providerEventId: string;
  title: string;
  description: string;
  hazardType: HazardType;
  severity: Severity;
  /** How `severity` was derived — never left implicit. */
  severityBasis: string;
  /** Provider-native severity text, if any. */
  severityDetail?: string;
  status: IncidentStatus;
  statusBasis: string;
  country?: string;
  /** Area text taken from the source (e.g. trailing part of a USGS place string). */
  region?: string;
  locationName: string;
  latitude: number;
  longitude: number;
  magnitude?: number;
  depthKm?: number;
  /** When the hazard occurred / began (ISO UTC). */
  eventTimestamp: string;
  /** Last update reported by the source (ISO UTC). */
  sourceUpdatedAt: string;
  /** When this application ingested the record (ISO UTC). */
  ingestedAt: string;
  sourceUrl: string;
  verificationStatus: VerificationStatus;
  dataQuality: "ok" | "partial";
  alsoReportedBy?: { providerId: string; url: string; note?: string }[];
  /** Original provider payload; omitted from list responses. */
  raw?: unknown;
}

export interface ProviderStatus {
  providerId: string;
  name: string;
  homepage: string;
  hazards: HazardType[];
  /** "incidents" feed the incident list; "layer" providers feed a map overlay only. */
  kind: "incidents" | "layer";
  /** False when required credentials are absent (e.g. no FIRMS key). Not an error. */
  configured: boolean;
  ok: boolean;
  error?: string;
  /** Time of the last successful fetch from this provider (ISO), if any. */
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  latencyMs?: number;
  eventCount: number;
  pollIntervalSeconds?: number;
  nextRunAt?: string;
  consecutiveFailures?: number;
}

export interface EventHistoryEntry {
  recordedAt: string;
  changeType: "created" | "updated";
  changedFields: string[];
  severity: Severity;
  status: IncidentStatus;
  magnitude?: number;
  title: string;
  sourceUpdatedAt: string;
}

/** "database": Supabase is the source of truth. "live": development mode, providers fetched per request. */
export type DataMode = "database" | "live";

export interface DisasterStatistics {
  total: number;
  active: number;
  last24h: number;
  bySeverity: Partial<Record<Severity, number>>;
  byHazard: Partial<Record<HazardType, number>>;
  byProvider: Record<string, number>;
}

export const HAZARD_META: Record<HazardType, { label: string }> = {
  earthquake: { label: "Earthquake" },
  flood: { label: "Flood" },
  tropical_cyclone: { label: "Tropical cyclone" },
  hurricane_typhoon: { label: "Hurricane / typhoon" },
  wildfire: { label: "Wildfire" },
  volcano: { label: "Volcano" },
  landslide: { label: "Landslide" },
  tsunami: { label: "Tsunami" },
  severe_weather: { label: "Severe weather" },
  tornado: { label: "Tornado" },
  drought: { label: "Drought" },
  extreme_heat: { label: "Extreme heat" },
  extreme_cold: { label: "Extreme cold" },
  nuclear_accident: { label: "Nuclear accident" },
  other: { label: "Other natural hazard" },
};

export const SEVERITY_ORDER: Severity[] = ["critical", "high", "moderate", "low", "unknown"];

export const SEVERITY_META: Record<Severity, { label: string; color: string; rank: number }> = {
  critical: { label: "Critical", color: "#ef4444", rank: 4 },
  high: { label: "High", color: "#f97316", rank: 3 },
  moderate: { label: "Moderate", color: "#f59e0b", rank: 2 },
  low: { label: "Low", color: "#3b82f6", rank: 1 },
  unknown: { label: "Unknown", color: "#8b95a5", rank: 0 },
};

export const VERIFICATION_LABEL: Record<VerificationStatus, string> = {
  official: "Official warning",
  provider_reported: "Provider-reported",
  preliminary: "Preliminary report",
};
