"use client";

import { useState } from "react";
import type { Filters } from "@/lib/filters";

/** Plain-language question → the app's own filters. The user reviews the result in the normal filter UI. */
export default function AiAsk({ onApply }: { onApply: (f: Filters) => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch(`/api/ai/search?q=${encodeURIComponent(q.trim())}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      onApply(j.filters as Filters);
      setNote("Filters applied from your question.");
    } catch (err) {
      setNote(`Could not interpret that: ${err instanceof Error ? err.message : "unknown error"}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={ask} className="space-y-1.5" aria-label="Ask AI for filters">
      <label htmlFor="ai-ask" className="text-xs font-semibold text-muted">Ask in plain language (AI)</label>
      <div className="flex gap-2">
        <input
          id="ai-ask"
          data-testid="ai-ask-input"
          value={q}
          maxLength={300}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. active earthquakes in Japan this week"
          className="min-w-0 flex-1 rounded-lg border border-line bg-panel2 px-3 py-1.5 text-sm"
        />
        <button type="submit" disabled={busy || !q.trim()} data-testid="ai-ask-submit" className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accentfg disabled:opacity-50">
          {busy ? "Working…" : "Apply"}
        </button>
      </div>
      {note && <p className="text-[11px] text-muted" role="status" data-testid="ai-ask-note">{note}</p>}
    </form>
  );
}
