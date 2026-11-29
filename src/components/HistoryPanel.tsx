"use client";

import { useState } from "react";
import { HAZARD_META, type HazardType } from "@/lib/types";
import { Icon, ICONS } from "./ui";

export interface HistoryQuery {
  from: string;
  to: string;
  hazards: HazardType[];
  minMagnitude: number;
}

const HAZARDS: HazardType[] = ["earthquake", "tropical_cyclone", "flood", "wildfire", "volcano", "drought"];
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

export default function HistoryPanel({ loading, error, onSearch, onClose }: { loading: boolean; error: string | null; onSearch: (q: HistoryQuery) => void; onClose: () => void }) {
  const [q, setQ] = useState<HistoryQuery>({ from: day(-8), to: day(-1), hazards: [], minMagnitude: 4.5 });
  const days = (Date.parse(q.to) - Date.parse(q.from)) / 864e5;
  const invalid = !q.from || !q.to || days < 0 ? "Start date must be on or before end date." : days > 31 ? "Choose a range of 31 days or less." : q.from > day(0) ? "Start date can’t be in the future." : null;
  return (
    <form
      role="dialog"
      aria-label="Historical events"
      data-testid="history-panel"
      onSubmit={(e) => { e.preventDefault(); if (!invalid) onSearch(q); }}
      className="flex max-h-[70vh] flex-col rounded-t-2xl border border-line bg-panel shadow-2xl md:rounded-xl"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">Historical events</h2>
        <button type="button" onClick={onClose} aria-label="Close history" className="rounded-md p-1 hover:bg-panel2"><Icon d={ICONS.close} /></button>
      </div>
      <div className="scroll-thin space-y-4 overflow-y-auto p-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-muted">From
            <input type="date" required value={q.from} max={day(0)} onChange={(e) => setQ({ ...q, from: e.target.value })} className="mt-1 block w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm text-fg" data-testid="history-from" />
          </label>
          <label className="text-xs text-muted">To
            <input type="date" required value={q.to} max={day(0)} onChange={(e) => setQ({ ...q, to: e.target.value })} className="mt-1 block w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm text-fg" data-testid="history-to" />
          </label>
        </div>
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Types <span className="font-normal normal-case">(none = all)</span></legend>
          <div className="flex flex-wrap gap-2">
            {HAZARDS.map((h) => {
              const on = q.hazards.includes(h);
              return (
                <button type="button" key={h} aria-pressed={on} onClick={() => setQ({ ...q, hazards: on ? q.hazards.filter((x) => x !== h) : [...q.hazards, h] })}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium ${on ? "border-accent bg-accent text-accentfg" : "border-line bg-panel2"}`}>
                  {HAZARD_META[h].label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <label className="block text-xs text-muted">Minimum earthquake magnitude
          <select value={q.minMagnitude} onChange={(e) => setQ({ ...q, minMagnitude: Number(e.target.value) })} className="mt-1 block w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm text-fg">
            {[2.5, 4.5, 5.5, 6.5].map((m) => <option key={m} value={m}>M {m}+</option>)}
          </select>
        </label>
        <p className="text-[11px] text-muted">Results come from provider archives: USGS FDSN (earthquakes) and GDACS search (up to 500 events). Range up to 31 days.</p>
        {(invalid || error) && <p role="alert" className="text-xs text-red-400">{invalid ?? error}</p>}
      </div>
      <div className="border-t border-line p-3">
        <button type="submit" disabled={!!invalid || loading} className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accentfg" data-testid="history-submit">
          {loading ? "Searching archives…" : "Show on map"}
        </button>
      </div>
    </form>
  );
}
