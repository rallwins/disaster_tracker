import type { DisasterEvent, HazardType } from "../types";

export interface ProviderAdapter {
  id: string;
  name: string;
  homepage: string;
  /** Hazards this provider can actually supply. Drives which categories the UI shows. */
  hazards: HazardType[];
  /** Fetch + normalize. Must throw on failure — never return fabricated data. */
  fetchEvents(ingestedAt: Date): Promise<DisasterEvent[]>;
  /** Optional: query the provider's own archive for a past date range. */
  fetchHistory?(range: HistoryRange, ingestedAt: Date): Promise<DisasterEvent[]>;
}

export interface HistoryRange {
  from: Date;
  to: Date;
  hazards?: HazardType[];
  minMagnitude?: number;
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export async function fetchJson<T>(url: string, opts: { revalidate?: number; retries?: number; timeoutMs?: number } = {}): Promise<T> {
  const { revalidate = 60, retries = 2, timeoutMs = 12000 } = opts;
  // Retries use exponential backoff (400 ms, 800 ms, …).
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: "application/json", "user-agent": "DisasterWatchAI/0.1" },
        next: { revalidate },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      return (await res.json()) as T;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("fetch failed");
}
