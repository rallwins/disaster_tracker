"use client";

import { useEffect, useState } from "react";
import { fmtCoords, fmtUtc, timeAgo } from "@/lib/format";
import { HAZARD_META, SEVERITY_META, VERIFICATION_LABEL, type DataMode, type DisasterEvent, type EventHistoryEntry } from "@/lib/types";
import { Icon, ICONS, SeverityBadge } from "./ui";
import AiBrief from "./AiBrief";

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="text-muted">{k}</dt>
      <dd className="min-w-0 break-words">{v}</dd>
    </div>
  );
}

type Detail =
  | { state: "loading" }
  | { state: "ok"; raw: unknown; history: EventHistoryEntry[]; mode: DataMode }
  | { state: "missing" }
  | { state: "error"; message: string };

const FIELD_LABEL: Record<string, string> = { severity: "severity", status: "status", magnitude: "magnitude", title: "title", description: "description", location: "location", depth_km: "depth", verification_status: "verification" };

function Timeline({ detail, archive }: { detail: Detail; archive: boolean }) {
  const note = (t: string) => <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted" data-testid="timeline-note">{t}</p>;
  if (archive) return note("Archive result from the provider’s historical API. No update history is stored for archive results.");
  if (detail.state === "loading") return <div className="skeleton h-10" aria-label="Loading timeline" />;
  if (detail.state === "missing") return note("This incident is no longer in the current provider feed, so no update history is available.");
  if (detail.state === "error") return note(`Update history unavailable: ${detail.message}`);
  if (detail.mode === "live") return note("Update history is recorded only when the database is configured (currently development mode). No timeline is shown rather than guessing one.");
  if (detail.history.length <= 1) return note(`No changes recorded since first ingestion${detail.history[0] ? ` (${fmtUtc(detail.history[0].recordedAt)})` : ""}.`);
  return (
    <ol className="relative space-y-3 border-l border-line pl-4" data-testid="timeline">
      {detail.history.map((h, i) => (
        <li key={i} className="text-xs">
          <span aria-hidden className="absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full" style={{ background: SEVERITY_META[h.severity].color }} />
          <p className="font-medium">{h.changeType === "created" ? "First recorded" : `Changed: ${h.changedFields.map((f) => FIELD_LABEL[f] ?? f).join(", ")}`}</p>
          <p className="text-muted">
            Recorded {fmtUtc(h.recordedAt)} · source update {fmtUtc(h.sourceUpdatedAt)} · {SEVERITY_META[h.severity].label}, {h.status}
            {h.magnitude != null ? `, M ${h.magnitude}` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function IncidentPanel({ event, syncedAt, now, archive = false, onClose }: { event: DisasterEvent; syncedAt?: string; now: number; archive?: boolean; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail>({ state: "loading" });

  useEffect(() => {
    if (archive) return;
    const ctrl = new AbortController();
    fetch(`/api/disasters/${encodeURIComponent(event.id)}`, { signal: ctrl.signal })
      .then(async (r) => {
        if (r.status === 404) return setDetail({ state: "missing" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        setDetail({ state: "ok", raw: j.event.raw, history: j.history ?? [], mode: j.mode });
      })
      .catch((e) => { if (e.name !== "AbortError") setDetail({ state: "error", message: e.message }); });
    return () => ctrl.abort();
  }, [event.id, archive]);

  return (
    <aside aria-label="Incident details" data-testid="incident-panel" className="flex max-h-full min-h-0 flex-col overflow-hidden rounded-t-2xl border border-line bg-panel shadow-2xl md:rounded-xl">
      <header className="flex items-start justify-between gap-3 border-b border-line p-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{HAZARD_META[event.hazardType].label}</p>
          <h2 className="mt-0.5 text-lg font-bold leading-snug" data-testid="incident-title">{event.title}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SeverityBadge severity={event.severity} />
            <span className="rounded-full border border-line px-2 py-0.5 text-xs capitalize">{event.status}</span>
            <span className="rounded-full border border-line px-2 py-0.5 text-xs">{VERIFICATION_LABEL[event.verificationStatus]}</span>
          </div>
        </div>
        <button onClick={onClose} aria-label="Close incident details" className="rounded-md p-1.5 hover:bg-panel2"><Icon d={ICONS.close} /></button>
      </header>

      <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p className="text-sm leading-relaxed">{event.description}</p>

        <dl className="divide-y divide-line rounded-lg border border-line px-3">
          <Row k="Location" v={event.locationName} />
          {event.country && <Row k="Country / area" v={event.country} />}
          {!event.country && event.region && <Row k="Region" v={<>{event.region} <span className="text-muted">(from source place name)</span></>} />}
          <Row k="Coordinates" v={fmtCoords(event.latitude, event.longitude)} />
          {event.magnitude != null && <Row k="Magnitude" v={`M ${event.magnitude}`} />}
          {event.depthKm != null && <Row k="Depth" v={`${event.depthKm.toFixed(1)} km`} />}
          <Row k="Severity basis" v={<span className="text-muted">{event.severityBasis}</span>} />
        </dl>

        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Timing</h3>
          <dl className="divide-y divide-line rounded-lg border border-line px-3">
            <Row k="Occurred" v={<>{fmtUtc(event.eventTimestamp)} <span className="text-muted">({timeAgo(event.eventTimestamp, now)})</span></>} />
            <Row k="Source updated" v={<>{fmtUtc(event.sourceUpdatedAt)} <span className="text-muted">({timeAgo(event.sourceUpdatedAt, now)})</span></>} />
            <Row k="Ingested" v={fmtUtc(event.ingestedAt)} />
            {syncedAt && <Row k="Last app sync" v={fmtUtc(syncedAt)} />}
          </dl>
        </div>

        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Source &amp; provenance</h3>
          <dl className="divide-y divide-line rounded-lg border border-line px-3">
            <Row k="Provider" v={`${event.providerId.toUpperCase()} · ${event.providerEventId}`} />
            <Row k="Status basis" v={<span className="text-muted">{event.statusBasis}</span>} />
            <Row k="Data quality" v={event.dataQuality === "ok" ? "Complete" : "Partial — some fields missing at source"} />
            <Row
              k="Official page"
              v={<a href={event.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent underline">Open source <Icon d={ICONS.ext} className="h-3.5 w-3.5" /></a>}
            />
            {event.alsoReportedBy?.map((o) => (
              <Row key={o.url} k="Also reported by" v={<><a href={o.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">{o.providerId.toUpperCase()}</a>{o.note && <span className="text-muted"> — {o.note}</span>}</>} />
            ))}
          </dl>
        </div>

        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Update timeline</h3>
          <Timeline detail={detail} archive={archive} />
        </div>

        {!archive && <AiBrief eventId={event.id} />}

        {!archive && (
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-accent">View original source payload</summary>
            <pre className="scroll-thin mt-2 max-h-60 overflow-auto rounded-lg bg-panel2 p-2 text-[11px]">
              {detail.state === "ok" ? JSON.stringify(detail.raw, null, 2) : detail.state === "loading" ? "Loading…" : "Unavailable"}
            </pre>
          </details>
        )}
      </div>
      <p className="border-t border-line px-4 py-2 text-[11px] text-muted">Informational only. For emergency instructions, contact your local authorities.</p>
    </aside>
  );
}
