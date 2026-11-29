"use client";

import { fmtUtc, timeAgo } from "@/lib/format";
import type { RealtimeState } from "@/lib/realtime";
import type { DataMode, ProviderStatus } from "@/lib/types";
import { Icon, ICONS } from "./ui";

interface Props {
  providers: ProviderStatus[];
  mode?: DataMode;
  realtime: RealtimeState;
  fetchedAt?: string;
  pollSeconds: number;
  now: number;
  onClose: () => void;
}

function state(p: ProviderStatus): { label: string; color: string } {
  if (!p.configured) return { label: "Not configured", color: "#8b95a5" };
  if (p.ok) return { label: "Operational", color: "#22c55e" };
  if (!p.lastSuccessAt && !p.lastAttemptAt && p.kind === "layer") return { label: "Ready (no requests yet)", color: "#5aa9ff" };
  return { label: "Unavailable", color: "#ef4444" };
}

export default function ProviderHealth({ providers, mode, realtime, fetchedAt, pollSeconds, now, onClose }: Props) {
  return (
    <div role="dialog" aria-label="Data sources and health" data-testid="provider-health" className="w-[min(420px,calc(100vw-1.5rem))] rounded-xl border border-line bg-panel shadow-2xl">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">Data sources</h2>
        <button onClick={onClose} aria-label="Close data sources" className="rounded-md p-1 hover:bg-panel2"><Icon d={ICONS.close} /></button>
      </div>
      <div className="space-y-3 p-4 text-sm">
        <div className="rounded-lg border border-line p-3 text-xs">
          {mode === "database" ? (
            <p><strong>Database mode.</strong> Incidents are ingested on a schedule into Supabase and served from there.</p>
          ) : (
            <p data-testid="dev-mode-note"><strong>Development mode.</strong> No database configured: providers are queried directly on each request. Data is real, but there is no persistence or change history.</p>
          )}
          <p className="mt-1.5 text-muted">
            Updates: {realtime === "live" ? "Realtime push (Supabase) + refresh every 10 min" : realtime === "connecting" ? "Connecting to realtime…" : realtime === "error" ? `Realtime unavailable — polling every ${pollSeconds / 60} min` : `Polling every ${pollSeconds / 60} min`}
          </p>
          {fetchedAt && <p className="mt-0.5 text-muted">Last successful sync: {fmtUtc(fetchedAt)} ({timeAgo(fetchedAt, now)})</p>}
        </div>
        <ul className="space-y-2">
          {providers.map((p) => {
            const s = state(p);
            return (
              <li key={p.providerId} className="rounded-lg border border-line p-3" data-testid={`provider-${p.providerId}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <a href={p.homepage} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline">{p.name}</a>
                    <p className="text-[11px] text-muted">{p.kind === "layer" ? "Map overlay" : "Incident feed"} · {p.providerId.toUpperCase()}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />{s.label}</span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-muted">
                  {p.kind === "incidents" && <><dt>Records</dt><dd className="text-fg">{p.eventCount}</dd></>}
                  {p.lastSuccessAt && <><dt>Last success</dt><dd className="text-fg">{timeAgo(p.lastSuccessAt, now)}</dd></>}
                  {p.latencyMs != null && <><dt>Duration</dt><dd className="text-fg">{p.latencyMs} ms</dd></>}
                  {p.pollIntervalSeconds && <><dt>Poll interval</dt><dd className="text-fg">{Math.round(p.pollIntervalSeconds / 60)} min</dd></>}
                  {p.nextRunAt && <><dt>Next run</dt><dd className="text-fg">{fmtUtc(p.nextRunAt)}</dd></>}
                  {!!p.consecutiveFailures && <><dt>Failures in a row</dt><dd className="text-fg">{p.consecutiveFailures}</dd></>}
                </dl>
                {p.error && <p className={`mt-2 text-xs ${p.configured ? "text-red-400" : "text-muted"}`}>{p.error}</p>}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
