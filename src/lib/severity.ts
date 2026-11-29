import type { Severity } from "./types";

export interface SeverityResult {
  severity: Severity;
  basis: string;
}

/** USGS PAGER alert level (impact-based, from the source) takes priority. */
export function usgsSeverity(alert: string | null | undefined, magnitude: number | null | undefined): SeverityResult {
  const map: Record<string, Severity> = { red: "critical", orange: "high", yellow: "moderate", green: "low" };
  const a = alert?.toLowerCase();
  if (a && map[a]) return { severity: map[a], basis: `USGS PAGER alert level "${a}"` };
  if (typeof magnitude === "number" && Number.isFinite(magnitude)) {
    const severity: Severity = magnitude >= 7 ? "critical" : magnitude >= 6 ? "high" : magnitude >= 5 ? "moderate" : "low";
    return {
      severity,
      basis: "DisasterWatch rule on magnitude (≥7 critical, ≥6 high, ≥5 moderate, else low); no PAGER alert issued",
    };
  }
  return { severity: "unknown", basis: "No PAGER alert or magnitude in source data" };
}

/** GDACS alert level (Green/Orange/Red) mapped to the normalized model. */
export function gdacsSeverity(alertLevel: string | null | undefined): SeverityResult {
  switch (alertLevel?.toLowerCase()) {
    case "red":
      return { severity: "critical", basis: 'GDACS alert level "Red"' };
    case "orange":
      return { severity: "high", basis: 'GDACS alert level "Orange"' };
    case "green":
      return { severity: "low", basis: 'GDACS alert level "Green"' };
    default:
      return { severity: "unknown", basis: "No GDACS alert level in source data" };
  }
}
