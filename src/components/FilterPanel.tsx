"use client";

import { type Filters } from "@/lib/filters";
import { HAZARD_META, SEVERITY_META, SEVERITY_ORDER, type HazardType, type ProviderStatus, type Severity } from "@/lib/types";
import { Icon, ICONS } from "./ui";
import AiAsk from "./AiAsk";

interface Props {
  filters: Filters;
  onChange: (f: Filters) => void;
  onClear: () => void;
  onClose: () => void;
  /** Hazards a configured provider can supply, with counts under the other active filters. */
  hazardCounts: { hazard: HazardType; count: number }[];
  providers: ProviderStatus[];
  resultCount: number;
  areas: { area: string; count: number }[];
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function Chip({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      data-testid={testId}
      className={`rounded-full border px-3 py-1.5 text-xs font-medium ${active ? "border-accent bg-accent text-accentfg" : "border-line bg-panel2 text-fg"}`}
    >
      {children}
    </button>
  );
}

export default function FilterPanel({ filters, onChange, onClear, onClose, hazardCounts, providers, resultCount, areas }: Props) {
  return (
    <div role="dialog" aria-label="Filters" className="flex max-h-[70vh] flex-col rounded-t-2xl border border-line bg-panel shadow-2xl md:max-h-[calc(100vh-11rem)] md:rounded-xl">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">Filters <span className="font-normal text-muted">· {resultCount} results</span></h2>
        <div className="flex items-center gap-2">
          <button onClick={onClear} className="text-xs font-semibold text-accent underline">Clear all</button>
          <button onClick={onClose} aria-label="Close filters" className="rounded-md p-1 hover:bg-panel2"><Icon d={ICONS.close} /></button>
        </div>
      </div>
      <div className="scroll-thin space-y-4 overflow-y-auto p-4">
        <AiAsk onApply={onChange} />
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Disaster type</legend>
          <div className="flex flex-wrap gap-2">
            {hazardCounts.map(({ hazard, count }) => (
              <Chip key={hazard} active={filters.hazards.includes(hazard)} onClick={() => onChange({ ...filters, hazards: toggle(filters.hazards, hazard) })} testId={`hazard-${hazard}`}>
                {HAZARD_META[hazard].label} <span className="opacity-70">{count}</span>
              </Chip>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">Only types with a configured data source are shown.</p>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Severity</legend>
          <div className="flex flex-wrap gap-2">
            {SEVERITY_ORDER.map((s: Severity) => (
              <Chip key={s} active={filters.severities.includes(s)} onClick={() => onChange({ ...filters, severities: toggle(filters.severities, s) })} testId={`severity-${s}`}>
                <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: SEVERITY_META[s].color }} />
                {SEVERITY_META[s].label}
              </Chip>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted">Country / region</span>
          <select
            value={filters.area ?? ""}
            onChange={(e) => onChange({ ...filters, area: e.target.value || undefined })}
            className="block w-full rounded-md border border-line bg-panel2 px-2 py-2 text-sm"
            data-testid="area-select"
          >
            <option value="">All areas</option>
            {areas.map((a) => <option key={a.area} value={a.area}>{a.area} ({a.count})</option>)}
          </select>
          <span className="mt-1 block text-[11px] text-muted">Country as reported by GDACS, or the region in the USGS place name.</span>
        </label>
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Event time</legend>
          <div className="flex gap-2">
            {(["24h", "7d", "all"] as const).map((w) => (
              <Chip key={w} active={filters.window === w} onClick={() => onChange({ ...filters, window: w })}>{w === "24h" ? "Last 24 h" : w === "7d" ? "Last 7 days" : "Any time"}</Chip>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Status</legend>
          <div className="flex gap-2">
            {(["all", "active", "resolved"] as const).map((s) => (
              <Chip key={s} active={filters.status === s} onClick={() => onChange({ ...filters, status: s })}>{s[0].toUpperCase() + s.slice(1)}</Chip>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Data provider</legend>
          <div className="flex flex-wrap gap-2">
            {providers.filter((p) => p.kind === "incidents").map((p) => (
              <Chip key={p.providerId} active={filters.providers.includes(p.providerId)} onClick={() => onChange({ ...filters, providers: toggle(filters.providers, p.providerId) })}>
                {p.providerId.toUpperCase()} {!p.ok && <span title={p.error}>⚠</span>}
              </Chip>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}
