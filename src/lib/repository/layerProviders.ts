import "server-only";
import { firmsConfig, firmsHealth } from "../providers/firms";
import type { ProviderStatus } from "../types";

/** Map-layer providers (not incident feeds). Status reflects configuration + last layer request on this instance. */
export function layerProviderStatuses(): ProviderStatus[] {
  const f = firmsConfig();
  return [
    {
      providerId: "firms",
      name: "NASA FIRMS active fire detections",
      homepage: "https://firms.modaps.eosdis.nasa.gov/",
      hazards: ["wildfire"],
      kind: "layer",
      configured: f.configured,
      ok: f.configured && !firmsHealth.lastError,
      error: !f.configured ? "FIRMS_MAP_KEY not configured" : firmsHealth.lastError,
      lastSuccessAt: firmsHealth.lastSuccessAt,
      lastAttemptAt: firmsHealth.lastAttemptAt,
      eventCount: firmsHealth.lastCount ?? 0,
    },
  ];
}
