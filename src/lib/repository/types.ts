import type { Filters } from "../filters";
import type { DataMode, DisasterEvent, DisasterStatistics, EventHistoryEntry, ProviderStatus } from "../types";

export interface SearchQuery extends Filters {
  from?: string;
  to?: string;
  bbox?: number[];
  lat?: number;
  lon?: number;
  radiusKm?: number;
  sort: "recent" | "severity" | "nearest";
  limit: number;
  offset: number;
}

export interface SearchResult {
  events: (DisasterEvent & { distanceKm?: number })[];
  total: number;
  /** Last successful synchronization with providers (ISO). */
  fetchedAt: string;
  providers: ProviderStatus[];
  mode: DataMode;
}

export interface EventRepository {
  mode: DataMode;
  search(q: SearchQuery): Promise<SearchResult>;
  get(id: string): Promise<{ event: DisasterEvent; history: EventHistoryEntry[] } | null>;
  statistics(range: { from?: string; to?: string }): Promise<DisasterStatistics>;
  providers(): Promise<ProviderStatus[]>;
}
