"use client";

import { fmtKm, timeAgo } from "@/lib/format";
import { HAZARD_META, type DisasterEvent } from "@/lib/types";
import { SeverityBadge } from "./ui";

export type SortKey = "recent" | "severity" | "nearest";

interface Props {
  events: DisasterEvent[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  canSortNearest: boolean;
  distanceOf?: (e: DisasterEvent) => number | undefined;
  hasFilters: boolean;
  onClearFilters: () => void;
  onRetry: () => void;
  onSelect: (id: string) => void;
  now: number;
  /** Desktop only: when provided, a collapse control is shown in the header. */
  onCollapse?: () => void;
}

export default function FeedPanel({ events, loading, error, selectedId, sort, onSort, canSortNearest, distanceOf, hasFilters, onClearFilters, onRetry, onSelect, now, onCollapse }: Props) {
  return (
    <section aria-label="Disaster feed" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h2 className="text-sm font-semibold" data-testid="result-count">
          {loading ? "Loading…" : `${events.length.toLocaleString()} incident${events.length === 1 ? "" : "s"}`}
        </h2>
        {onCollapse && (
          <button onClick={onCollapse} aria-label="Collapse incident list" aria-expanded="true" data-testid="feed-collapse" className="hidden rounded-md p-1 text-muted hover:bg-panel2 md:block">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
          </button>
        )}
        <label className="flex items-center gap-1.5 text-xs text-muted">
          Sort
          <select
            value={sort}
            onChange={(e) => onSort(e.target.value as SortKey)}
            className="rounded-md border border-line bg-panel2 px-2 py-1 text-xs text-fg"
            aria-label="Sort incidents"
          >
            <option value="recent">Most recent</option>
            <option value="severity">Highest severity</option>
            <option value="nearest" disabled={!canSortNearest}>
              Nearest{canSortNearest ? "" : " (set location)"}
            </option>
          </select>
        </label>
      </div>

      <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-testid="feed-list">
        {loading && !events.length &&
          Array.from({ length: 7 }).map((_, i) => (
            <li key={i} className="space-y-2 border-b border-line p-3" aria-hidden>
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-3 w-1/2" />
            </li>
          ))}
        {error && !events.length && (
          <li className="p-4 text-sm">
            <p className="font-semibold">Couldn’t load incidents</p>
            <p className="mt-1 text-muted">{error}</p>
            <button onClick={onRetry} className="mt-3 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accentfg">Retry</button>
          </li>
        )}
        {!loading && !error && !events.length && (
          <li className="p-4 text-sm" data-testid="empty-state">
            <p className="font-semibold">No incidents match these filters</p>
            <p className="mt-1 text-muted">Try widening the time window or severity, or clear all filters.</p>
            {hasFilters && <button onClick={onClearFilters} className="mt-3 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accentfg">Clear all filters</button>}
          </li>
        )}
        {events.map((e) => {
          const d = distanceOf?.(e);
          return (
            <li key={e.id}>
              <button
                onClick={() => onSelect(e.id)}
                aria-current={e.id === selectedId}
                data-testid="feed-item"
                className={`block w-full border-b border-line px-3 py-2.5 text-left hover:bg-panel2 ${e.id === selectedId ? "bg-panel2 ring-1 ring-inset ring-accent" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold leading-snug">{e.title}</span>
                  <SeverityBadge severity={e.severity} />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted">
                  <span>{HAZARD_META[e.hazardType].label}</span>
                  <span>· {e.locationName}</span>
                  <span>· {timeAgo(e.eventTimestamp, now)}</span>
                  {d != null && <span>· {fmtKm(d)} away</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted">
                  <span>{e.providerId.toUpperCase()}</span>
                  <span>· {e.status}</span>
                  <span>· updated {timeAgo(e.sourceUpdatedAt, now)}</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-line px-3 py-2 text-[11px] leading-snug text-muted">
        Informational only — not a substitute for official emergency services. Follow instructions from your local authorities.
      </p>
    </section>
  );
}
