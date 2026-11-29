"use client";

import { useState } from "react";

type Brief = { summary: string; impact: string; preparedness: string[]; limitations: string };
type State = { state: "idle" } | { state: "loading" } | { state: "ok"; brief: Brief; cached: boolean } | { state: "error"; message: string };

/** On-demand AI brief. Generated text is labelled and never replaces provider data. */
export default function AiBrief({ eventId }: { eventId: string }) {
  const [s, setS] = useState<State>({ state: "idle" });

  async function generate() {
    setS({ state: "loading" });
    try {
      const r = await fetch(`/api/ai/brief/${encodeURIComponent(eventId)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setS({ state: "ok", brief: j.brief, cached: !!j.cached });
    } catch (e) {
      setS({ state: "error", message: e instanceof Error ? e.message : "Brief unavailable" });
    }
  }

  return (
    <section data-testid="ai-brief" aria-label="AI brief">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">AI brief</h3>
      {s.state === "idle" && (
        <button onClick={generate} data-testid="ai-brief-generate" className="rounded-lg border border-line bg-panel2 px-3 py-1.5 text-xs font-medium text-fg hover:bg-panel">
          Generate AI brief
        </button>
      )}
      {s.state === "loading" && <p className="text-xs text-muted" role="status">Writing brief…</p>}
      {s.state === "error" && (
        <p className="text-xs text-warn" data-testid="ai-brief-error">
          AI brief unavailable: {s.message}. <button onClick={generate} className="underline">Try again</button>
        </p>
      )}
      {s.state === "ok" && (
        <div className="space-y-2 text-sm" data-testid="ai-brief-body">
          <p className="text-[11px] text-muted">
            AI-generated from provider data{s.cached ? " (saved earlier)" : ""}. May be incomplete; verify with official sources.
          </p>
          <p><strong>Summary.</strong> {s.brief.summary}</p>
          {s.brief.impact && <p><strong>Possible impact.</strong> {s.brief.impact}</p>}
          {s.brief.preparedness.length > 0 && (
            <div>
              <strong>Preparedness.</strong>
              <ul className="ml-4 list-disc">{s.brief.preparedness.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}
          {s.brief.limitations && <p className="text-muted"><strong>Limits of this brief.</strong> {s.brief.limitations}</p>}
        </div>
      )}
    </section>
  );
}
