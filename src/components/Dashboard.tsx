"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyFilters, activeFilterCount, areaOptions, EMPTY_FILTERS, sortEvents, type Filters } from "@/lib/filters";
import { haversineKm } from "@/lib/dedupe";
import { ALERT_RADIUS_KM, nearbySevere } from "@/lib/alerts";
import { timeAgo } from "@/lib/format";
import { subscribeToDisasterChanges, type RealtimeState } from "@/lib/realtime";
import { HAZARD_META, SEVERITY_META, SEVERITY_ORDER, type DataMode, type DisasterEvent, type HazardType, type ProviderStatus } from "@/lib/types";
import type { Basemap, FiresStatus, FlyTarget } from "./MapView";
import FeedPanel, { type SortKey } from "./FeedPanel";
import FilterPanel from "./FilterPanel";
import HistoryPanel, { type HistoryQuery } from "./HistoryPanel";
import IncidentPanel from "./IncidentPanel";
import NearbyAlerts from "./NearbyAlerts";
import ProviderHealth from "./ProviderHealth";
import { Icon, ICONS } from "./ui";

const MapView = dynamic(() => import("./MapView"), { ssr: false, loading: () => <div className="absolute inset-0 skeleton" aria-label="Loading map" /> });

interface Meta { total: number; fetchedAt: string; providers: ProviderStatus[]; mode: DataMode }
type View = "map" | "feed";
interface HistoryState { query: HistoryQuery; events: DisasterEvent[]; providers: { providerId: string; ok: boolean; error?: string; count: number }[] }
interface FireOverlay { available: boolean; reason?: string }

const POLL_MS = 120_000;
const POLL_MS_REALTIME = 600_000; // safety net when realtime push is connected
const STALE_MS = 10 * 60_000;

export default function Dashboard() {
  const [events, setEvents] = useState<DisasterEvent[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [online, setOnline] = useState(true);

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<SortKey>("recent");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>("map");
  const [showFilters, setShowFilters] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [fly, setFly] = useState<FlyTarget | null>(null);
  const [user, setUser] = useState<{ lat: number; lon: number } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() => (typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"));
  const [toast, setToast] = useState<string | null>(null);
  const [searchFocus, setSearchFocus] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [realtime, setRealtime] = useState<RealtimeState>("off");
  const [showHealth, setShowHealth] = useState(false);
  const [feedCollapsed, setFeedCollapsed] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryState | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [showFires, setShowFires] = useState(false);
  const [fires, setFires] = useState<FiresStatus>({ state: "off" });
  const [fireOverlay, setFireOverlay] = useState<FireOverlay | null>(null);
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flyTo = useCallback((lat: number, lon: number, zoom?: number) => setFly((f) => ({ lat, lon, zoom, nonce: (f?.nonce ?? 0) + 1 })), []);

  // ---- data loading: Supabase Realtime push when configured, polling otherwise
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/disasters?limit=1000", { cache: "no-store" });
      if (!r.ok) throw new Error(`API returned HTTP ${r.status}`);
      const j = await r.json();
      setEvents(j.events);
      setMeta(j.meta);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, [load]);

  const pollMs = realtime === "live" ? POLL_MS_REALTIME : POLL_MS;
  useEffect(() => {
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, pollMs]);

  useEffect(
    () =>
      subscribeToDisasterChanges(() => {
        // Debounce bursts (one ingestion run can change hundreds of rows).
        clearTimeout(refetchTimer.current);
        refetchTimer.current = setTimeout(load, 2500);
      }, setRealtime),
    [load],
  );

  useEffect(() => {
    fetch("/api/map/layers")
      .then((r) => r.json())
      .then((j) => setFireOverlay(j.overlays?.find((o: { id: string }) => o.id === "fires") ?? null))
      .catch(() => setFireOverlay(null));
  }, []);

  async function searchHistory(q: HistoryQuery) {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const qs = new URLSearchParams({ from: q.from, to: q.to, minMagnitude: String(q.minMagnitude) });
      if (q.hazards.length) qs.set("hazards", q.hazards.join(","));
      const r = await fetch(`/api/disasters/history?${qs}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.issues?.[0]?.message ?? j.detail ?? j.error ?? `HTTP ${r.status}`);
      setHistory({ query: q, events: j.events, providers: j.providers });
      setSelectedId(null);
      setFilters(EMPTY_FILTERS);
      setHistoryOpen(false);
      setView("map");
      flyTo(20, 10, window.innerWidth < 768 ? 1 : 1.6);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : "History search failed");
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, []);

  useEffect(() => {
    try {
      const t = localStorage.getItem("dw-theme");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (t === "light" || t === "dark") { setTheme(t); if (t === "dark") setBasemap("dark"); }
    } catch {}
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setSelectedId(null); setShowFilters(false); setShowLayers(false); setShowHealth(false); setHistoryOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 4500); return () => clearTimeout(t); } }, [toast]);

  // ---- derived
  const providers = useMemo(() => meta?.providers ?? [], [meta]);
  // In history mode the dataset is the archive result; otherwise the live set.
  const source = history?.events ?? events;
  const availableHazards = useMemo(
    () => (history ? [...new Set(history.events.map((e) => e.hazardType))] : [...new Set(providers.filter((p) => p.ok && p.kind === "incidents").flatMap((p) => p.hazards))]) as HazardType[],
    [providers, history],
  );
  const filtered = useMemo(() => applyFilters(source, history ? { ...filters, window: "all" } : filters, now), [source, filters, now, history]);
  const areas = useMemo(() => areaOptions(source), [source]);
  const origin = user ?? undefined;
  const nearby = useMemo(() => (user ? nearbySevere(events, user) : []), [events, user]);
  const sorted = useMemo(() => sortEvents(filtered, sort, origin), [filtered, sort, origin]);
  const hazardCounts = useMemo(() => {
    const base = applyFilters(source, { ...filters, hazards: [], window: history ? "all" : filters.window }, now);
    return availableHazards
      .map((hazard) => ({ hazard, count: base.filter((e) => e.hazardType === hazard).length }))
      .sort((a, b) => b.count - a.count);
  }, [source, filters, availableHazards, now, history]);
  const selected = useMemo(() => source.find((e) => e.id === selectedId) ?? null, [source, selectedId]);
  const nFilters = activeFilterCount(filters);
  const syncedAgo = meta ? timeAgo(meta.fetchedAt, now) : "—";
  const stale = meta ? now - Date.parse(meta.fetchedAt) > STALE_MS : false;
  // Only incident feeds that should be working; an unconfigured overlay is not an outage.
  const isIncidentFeed = (p: ProviderStatus) => (p.kind ?? "incidents") === "incidents";
  const failedProviders = providers.filter((p) => isIncidentFeed(p) && p.configured !== false && !p.ok);
  const incidentProviders = providers.filter(isIncidentFeed);
  const sevCounts = useMemo(() => Object.fromEntries(SEVERITY_ORDER.map((s) => [s, filtered.filter((e) => e.severity === s).length])), [filtered]);

  // ---- actions
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    if (!id) return;
    setShowFilters(false);
    const e = source.find((x) => x.id === id);
    if (e) { flyTo(e.latitude, e.longitude, 6); setView("map"); }
  }, [source, flyTo]);

  function locate(thenNearby: boolean) {
    if (!navigator.geolocation) return setToast("Geolocation is not supported by this browser.");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const u = { lat: p.coords.latitude, lon: p.coords.longitude };
        setUser(u);
        flyTo(u.lat, u.lon, 5);
        if (thenNearby) { setSort("nearest"); setView("feed"); }
      },
      () => setToast("Location permission denied or unavailable. You can still search for a place."),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  async function goToPlace() {
    const q = filters.q?.trim();
    if (!q) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`, { headers: { accept: "application/json" } });
      const j = (await r.json()) as { lat: string; lon: string }[];
      if (!j[0]) return setToast(`No place found for “${q}”.`);
      flyTo(Number(j[0].lat), Number(j[0].lon), 6);
      setSearchFocus(false);
      setView("map");
    } catch {
      setToast("Place search is unavailable right now.");
    }
  }

  function toggleTheme() {
    const t = theme === "dark" ? "light" : "dark";
    setTheme(t);
    if (basemap !== "satellite") setBasemap(t);
    try { localStorage.setItem("dw-theme", t); } catch {}
  }

  const distanceOf = useCallback((e: DisasterEvent) => (user ? haversineKm(user.lat, user.lon, e.latitude, e.longitude) : undefined), [user]);

  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
  const padding = useMemo(
    () => (isDesktop ? { top: 60, bottom: 20, left: 20, right: 420 } : { top: 70, bottom: Math.round((typeof window !== "undefined" ? window.innerHeight : 800) * 0.5), left: 10, right: 10 }),
    // recomputed whenever a fly target changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fly, isDesktop],
  );

  const clearAll = () => setFilters(EMPTY_FILTERS);
  const chips: { key: string; label: string; clear: () => void }[] = [
    ...filters.hazards.map((h) => ({ key: `h${h}`, label: HAZARD_META[h].label, clear: () => setFilters({ ...filters, hazards: filters.hazards.filter((x) => x !== h) }) })),
    ...filters.severities.map((s) => ({ key: `s${s}`, label: `${SEVERITY_META[s].label} severity`, clear: () => setFilters({ ...filters, severities: filters.severities.filter((x) => x !== s) }) })),
    ...filters.providers.map((p) => ({ key: `p${p}`, label: p.toUpperCase(), clear: () => setFilters({ ...filters, providers: filters.providers.filter((x) => x !== p) }) })),
    ...(filters.status !== "all" ? [{ key: "st", label: `Status: ${filters.status}`, clear: () => setFilters({ ...filters, status: "all" }) }] : []),
    ...(filters.window !== "all" ? [{ key: "w", label: filters.window === "24h" ? "Last 24 h" : "Last 7 days", clear: () => setFilters({ ...filters, window: "all" }) }] : []),
    ...(filters.q ? [{ key: "q", label: `“${filters.q}”`, clear: () => setFilters({ ...filters, q: undefined }) }] : []),
    ...(filters.area ? [{ key: "a", label: filters.area, clear: () => setFilters({ ...filters, area: undefined }) }] : []),
  ];
  const syncLabel = history ? "Historical view" : stale ? "⚠ Data may be stale" : realtime === "live" ? "Realtime" : "Live data";

  const navBtn = (label: string, icon: string, active: boolean, onClick: () => void, extra?: string) => (
    <button key={label} onClick={onClick} aria-current={active ? "page" : undefined} className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? "text-accent" : "text-muted"} ${extra ?? ""}`}>
      <Icon d={icon} />
      {label}
    </button>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* ---------- Header ---------- */}
      <header className={`z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 md:gap-4 md:px-4 ${fullscreen ? "hidden" : ""}`}>
        <div className="flex items-center gap-2 font-bold">
          <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-accentfg"><Icon d={ICONS.alert} className="h-5 w-5" /></span>
          <span className="hidden sm:inline">DisasterWatch <span className="text-accent">AI</span></span>
        </div>

        <div className="relative min-w-0 flex-1 md:max-w-xl">
          <Icon d={ICONS.search} className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            aria-label="Search incidents or a place"
            placeholder="Search incidents or a place…"
            value={filters.q ?? ""}
            onChange={(e) => setFilters({ ...filters, q: e.target.value || undefined })}
            onFocus={() => setSearchFocus(true)}
            onBlur={() => setTimeout(() => setSearchFocus(false), 150)}
            onKeyDown={(e) => e.key === "Enter" && goToPlace()}
            className="h-10 w-full rounded-lg border border-line bg-panel2 pl-9 pr-3 text-sm placeholder:text-muted"
          />
          {searchFocus && filters.q && (
            <div className="absolute inset-x-0 top-11 z-40 rounded-lg border border-line bg-panel p-1 shadow-xl" role="listbox">
              <p className="px-3 py-1.5 text-xs text-muted" data-testid="search-count">{filtered.length} matching incident{filtered.length === 1 ? "" : "s"}</p>
              <button onMouseDown={(e) => e.preventDefault()} onClick={goToPlace} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-panel2" data-testid="goto-place">
                Go to place: <strong>{filters.q}</strong>
              </button>
            </div>
          )}
        </div>

        <button onClick={() => locate(false)} className="hidden items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm hover:bg-panel2 md:flex" aria-label="Use my location">
          <Icon d={ICONS.near} className="h-4 w-4" /> {user ? "Near you" : "Locate me"}
        </button>
        <button
          onClick={() => setShowHealth((s) => !s)}
          aria-expanded={showHealth}
          aria-label="Data sources and sync status"
          className="hidden items-center gap-2 rounded-lg px-2 py-1 text-right text-xs leading-tight text-muted hover:bg-panel2 lg:flex"
          data-testid="sync-status"
          title={meta ? `Last successful sync: ${meta.fetchedAt}` : undefined}
        >
          {meta?.mode === "live" && <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400" title="Development mode: no database configured">DEV</span>}
          <span>
            <span className="block font-medium text-fg">{syncLabel}</span>
            Synced {syncedAgo}
          </span>
        </button>
        <button disabled title="Notifications — coming in Phase 5" aria-label="Notifications (coming soon)" className="hidden rounded-lg p-2 md:block"><Icon d={ICONS.bell} /></button>
        <button onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} className="rounded-lg p-2 hover:bg-panel2"><Icon d={theme === "dark" ? ICONS.sun : ICONS.moon} /></button>
        <button disabled title="Accounts — coming in Phase 5" aria-label="Profile (coming soon)" className="hidden rounded-lg p-2 md:block"><Icon d={ICONS.user} /></button>
      </header>

      {/* ---------- Banners ---------- */}
      {user && nearby.length > 0 && (
        <div role="status" data-testid="nearby-alert" className="z-20 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-red-600 px-3 py-1.5 text-xs font-medium text-white">
          <span>
            {nearby.length} severe incident{nearby.length === 1 ? "" : "s"} within {ALERT_RADIUS_KM.toLocaleString()} km. Nearest is {Math.round(nearby[0].distanceKm).toLocaleString()} km away.
          </span>
          <button onClick={() => { setSort("nearest"); setView("feed"); }} className="underline">Show list</button>
          {notifPerm === "default" && (
            <button onClick={async () => setNotifPerm(await Notification.requestPermission())} className="underline">Enable notifications</button>
          )}
        </div>
      )}
      {(!online || (stale && !history) || error || (failedProviders.length > 0 && !history)) && (
        <div role="status" className="z-20 shrink-0 space-y-px text-xs font-medium">
          {!online && <div className="bg-amber-500 px-3 py-1.5 text-black">You’re offline. Showing the last data received{meta ? ` (${syncedAgo})` : ""}.</div>}
          {error && events.length > 0 && <div className="bg-amber-500 px-3 py-1.5 text-black">Couldn’t refresh: {error}. Showing data from {syncedAgo}.</div>}
          {stale && !error && !history && <div className="bg-amber-500 px-3 py-1.5 text-black">Data is more than 10 minutes old. Live updates may be interrupted.</div>}
          {!history && failedProviders.map((p) => (
            <div key={p.providerId} className="bg-red-600 px-3 py-1.5 text-white" data-testid="provider-error">
              {p.name} is unavailable ({p.error}). Its incidents are not shown — no substitute data is used.
            </div>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* ---------- Left rail (desktop) ---------- */}
        <nav aria-label="Primary" className={`hidden w-[72px] shrink-0 flex-col items-center gap-1 border-r border-line bg-panel py-3 md:flex ${fullscreen ? "md:hidden" : ""}`}>
          {[
            { l: "Live Map", i: ICONS.map, on: view === "map", act: () => setView("map") },
            { l: "Feed", i: ICONS.list, on: view === "feed", act: () => setView(view === "feed" ? "map" : "feed") },
            { l: "Nearby", i: ICONS.near, on: false, act: () => locate(true) },
          ].map((n) => (
            <button key={n.l} onClick={n.act} aria-current={n.on ? "page" : undefined} className={`flex w-14 flex-col items-center gap-0.5 rounded-lg py-2 text-[10px] font-medium ${n.on ? "bg-panel2 text-accent" : "text-muted hover:bg-panel2"}`}>
              <Icon d={n.i} />{n.l}
            </button>
          ))}
          <button onClick={() => setHistoryOpen((o) => !o)} aria-expanded={historyOpen} data-testid="rail-history" className={`flex w-14 flex-col items-center gap-0.5 rounded-lg py-2 text-[10px] font-medium ${history || historyOpen ? "bg-panel2 text-accent" : "text-muted hover:bg-panel2"}`}>
            <Icon d={ICONS.clock} />History
          </button>
          {[["Alerts", ICONS.bell], ["AI", ICONS.bot]].map(([l, i]) => (
            <button key={l} disabled title={`${l} — coming in a later phase`} className="flex w-14 flex-col items-center gap-0.5 py-2 text-[10px] text-muted"><Icon d={i} />{l}</button>
          ))}
        </nav>

        {/* ---------- Feed column ---------- */}
        <div className={`${view === "feed" ? "flex" : "hidden"} absolute inset-x-0 bottom-14 top-14 z-20 md:static md:inset-auto md:z-auto md:shrink-0 md:border-r md:border-line ${feedCollapsed ? "md:w-11" : "md:w-[340px]"} ${fullscreen ? "md:hidden" : "md:flex"}`}>
          {feedCollapsed && (
            <div className="hidden w-full flex-col items-center gap-3 bg-panel py-3 md:flex">
              <button onClick={() => setFeedCollapsed(false)} aria-label="Expand incident list" aria-expanded="false" data-testid="feed-expand" className="rounded-md p-1.5 text-muted hover:bg-panel2">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
              </button>
              <span className="text-xs font-semibold [writing-mode:vertical-rl]">{filtered.length} incidents</span>
            </div>
          )}
          <div className={`min-h-0 w-full ${feedCollapsed ? "md:hidden" : ""}`}>
            <FeedPanel
              events={sorted}
              loading={loading}
              error={error}
              selectedId={selectedId}
              sort={sort}
              onSort={setSort}
              canSortNearest={!!user}
              distanceOf={user ? distanceOf : undefined}
              hasFilters={nFilters > 0}
              onClearFilters={clearAll}
              onRetry={load}
              onSelect={select}
              now={now}
              onCollapse={() => setFeedCollapsed(true)}
            />
          </div>
        </div>

        {/* ---------- Map area ---------- */}
        <main className="relative min-w-0 flex-1" aria-label="Live disaster map">
          <MapView events={filtered} selectedId={selectedId} basemap={basemap} fly={fly} padding={padding} userLocation={user} onSelect={select} showFires={showFires} onFiresStatus={setFires} />

          {history && (
            <div className="absolute inset-x-2 top-[6.5rem] z-10 md:inset-x-auto md:left-1/2 md:top-16 md:-translate-x-1/2" data-testid="history-banner">
              <div className="flex items-center gap-3 rounded-full border border-accent bg-panel px-4 py-2 text-xs shadow-lg">
                <Icon d={ICONS.clock} className="h-4 w-4 shrink-0 text-accent" />
                <span>
                  <strong>History:</strong> {history.query.from} → {history.query.to} · {history.events.length} events
                  {history.providers.some((p) => !p.ok) && <span className="text-red-400"> · {history.providers.filter((p) => !p.ok).map((p) => p.providerId.toUpperCase()).join(", ")} unavailable</span>}
                </span>
                <button onClick={() => { setHistory(null); setSelectedId(null); }} className="shrink-0 rounded-full bg-accent px-3 py-1 font-semibold text-accentfg" data-testid="back-to-live">Back to live</button>
              </div>
            </div>
          )}

          {/* floating hazard chips + filter button */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 p-2 md:p-3">
            <div className="flex items-center gap-2">
              <button onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} data-testid="filter-button" className="pointer-events-auto flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-2 text-xs font-semibold shadow-lg">
                <Icon d={ICONS.filter} className="h-4 w-4" /> Filters{nFilters > 0 && <span className="rounded-full bg-accent px-1.5 text-accentfg" data-testid="filter-count">{nFilters}</span>}
              </button>
              <div className="no-scrollbar pointer-events-auto flex min-w-0 gap-2 overflow-x-auto" aria-label="Quick disaster type filters">
                {hazardCounts.filter((h) => h.count > 0 || filters.hazards.includes(h.hazard)).map(({ hazard, count }) => {
                  const on = filters.hazards.includes(hazard);
                  return (
                    <button
                      key={hazard}
                      aria-pressed={on}
                      data-testid={`quick-${hazard}`}
                      onClick={() => setFilters({ ...filters, hazards: on ? filters.hazards.filter((x) => x !== hazard) : [...filters.hazards, hazard] })}
                      className={`shrink-0 rounded-full border px-3 py-2 text-xs font-semibold shadow-lg ${on ? "border-accent bg-accent text-accentfg" : "border-line bg-panel"}`}
                    >
                      {HAZARD_META[hazard].label} <span className="opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {chips.length > 0 && (
              <div className="pointer-events-auto mt-2 flex flex-wrap items-center gap-1.5" data-testid="active-chips">
                {chips.map((c) => (
                  <button key={c.key} onClick={c.clear} aria-label={`Remove filter ${c.label}`} className="flex items-center gap-1 rounded-full border border-accent bg-panel px-2.5 py-1 text-xs shadow">
                    {c.label} <Icon d={ICONS.close} className="h-3 w-3" />
                  </button>
                ))}
                <button onClick={clearAll} className="rounded-full bg-panel px-2.5 py-1 text-xs font-semibold text-accent underline shadow">Clear all</button>
              </div>
            )}
          </div>

          {/* stats + legend */}
          <div className="pointer-events-none absolute bottom-24 left-2 z-10 hidden max-w-[260px] md:bottom-4 md:left-3 md:block">
            <div className="pointer-events-auto rounded-xl border border-line bg-panel/95 p-3 text-xs shadow-lg" data-testid="legend">
              <div className="mb-2 flex items-baseline justify-between"><span className="font-semibold">Severity</span><span className="text-muted">{filtered.length} shown</span></div>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
                {SEVERITY_ORDER.map((s) => (
                  <li key={s} className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded-full" style={{ background: SEVERITY_META[s].color }} />{SEVERITY_META[s].label} <span className="ml-auto text-muted">{sevCounts[s]}</span></li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-muted">Marker size ∝ severity; icon = disaster type. Severity derives from provider data (see incident details).</p>
              {showFires && (
                <p className="mt-2 border-t border-line pt-2 text-[11px]" data-testid="fires-legend">
                  <span aria-hidden className="mr-1.5 inline-block h-2.5 w-6 rounded-sm align-middle" style={{ background: "linear-gradient(90deg,#fde047,#fb923c,#ef4444)" }} />
                  Satellite fire detections (FIRMS){fires.state === "loading" ? " · loading…" : fires.state === "ok" ? ` · ${fires.detections?.toLocaleString()} in view` : fires.state === "error" ? ` · unavailable: ${fires.message}` : ""}
                  <span className="block text-muted">A detection is a hot pixel, not a confirmed incident.</span>
                </p>
              )}
            </div>
          </div>

          {/* map tools */}
          <div className="absolute right-2 top-[4.5rem] z-10 flex flex-col gap-2 md:right-3 md:top-16" style={{ right: selected && isDesktop ? 412 : undefined }}>
            <button onClick={() => setShowLayers((s) => !s)} aria-label="Map layers" aria-expanded={showLayers} className="grid h-11 w-11 place-items-center rounded-lg border border-line bg-panel shadow-lg"><Icon d={ICONS.layers} /></button>
            <button onClick={() => flyTo(20, 10, window.innerWidth < 768 ? 1 : 1.6)} aria-label="Reset to global view" className="grid h-11 w-11 place-items-center rounded-lg border border-line bg-panel shadow-lg"><Icon d={ICONS.home} /></button>
            <button onClick={() => locate(false)} aria-label="Locate me" className="grid h-11 w-11 place-items-center rounded-lg border border-line bg-panel shadow-lg"><Icon d={ICONS.near} /></button>
            <button
              onClick={() => setFullscreen((f) => !f)}
              aria-label={fullscreen ? "Exit full-screen map" : "Full-screen map"}
              aria-pressed={fullscreen}
              className="hidden h-11 w-11 place-items-center rounded-lg border border-line bg-panel text-lg font-bold shadow-lg md:grid"
            >⤢</button>
          </div>
          {showLayers && (
            <div className="absolute right-16 top-[4.5rem] z-20 w-64 rounded-xl border border-line bg-panel p-2 shadow-xl md:right-[4.5rem] md:top-16" role="menu" aria-label="Map layers" style={{ right: selected && isDesktop ? 470 : undefined }} data-testid="layers-menu">
              <p className="px-2 py-1 text-xs font-semibold text-muted">Basemap</p>
              {(["dark", "light", "satellite"] as Basemap[]).map((b) => (
                <button key={b} role="menuitemradio" aria-checked={basemap === b} onClick={() => { setBasemap(b); setShowLayers(false); }} className={`block w-full rounded-md px-2 py-2 text-left text-sm capitalize hover:bg-panel2 ${basemap === b ? "font-semibold text-accent" : ""}`}>{b}</button>
              ))}
              <p className="mt-2 border-t border-line px-2 pb-1 pt-2 text-xs font-semibold text-muted">Overlays</p>
              <label className={`flex items-start gap-2 rounded-md px-2 py-2 text-sm ${fireOverlay?.available ? "cursor-pointer hover:bg-panel2" : "opacity-60"}`}>
                <input type="checkbox" className="mt-1" checked={showFires} disabled={!fireOverlay?.available} onChange={(e) => setShowFires(e.target.checked)} data-testid="toggle-fires" />
                <span>
                  Active fire detections <span className="text-muted">(NASA FIRMS)</span>
                  {!fireOverlay?.available && <span className="block text-[11px] text-muted" data-testid="fires-unavailable">{fireOverlay?.reason ?? "Checking availability…"}</span>}
                </span>
              </label>
              <p className="px-2 pt-1 text-[11px] text-muted">Terrain, population and cyclone-track layers need data sources that aren’t configured yet.</p>
              <button onClick={() => { setShowHealth(true); setShowLayers(false); }} className="mt-1 block w-full rounded-md px-2 py-2 text-left text-sm text-accent hover:bg-panel2" data-testid="open-data-sources">Data sources &amp; health →</button>
            </div>
          )}

          {/* filter panel */}
          {showFilters && (
            <div className="fixed inset-x-0 bottom-14 z-30 md:absolute md:inset-x-auto md:bottom-auto md:left-3 md:top-[7.5rem] md:w-[380px]">
              <FilterPanel filters={filters} onChange={setFilters} onClear={clearAll} onClose={() => setShowFilters(false)} hazardCounts={hazardCounts} providers={providers} resultCount={filtered.length} areas={areas} />
            </div>
          )}

          {/* incident panel: right side (desktop) / bottom sheet (mobile) */}
          {selected && (
            <div className="fixed inset-x-0 bottom-14 z-30 max-h-[55dvh] md:absolute md:inset-x-auto md:bottom-3 md:right-3 md:top-3 md:max-h-none md:w-[400px]">
              <IncidentPanel key={selected.id} event={selected} syncedAt={history ? undefined : meta?.fetchedAt} now={now} archive={!!history} onClose={() => setSelectedId(null)} />
            </div>
          )}

          {historyOpen && (
            <div className="fixed inset-x-0 bottom-14 z-30 md:absolute md:inset-x-auto md:bottom-auto md:left-3 md:top-[7.5rem] md:w-[380px]">
              <HistoryPanel loading={historyLoading} error={historyError} onSearch={searchHistory} onClose={() => setHistoryOpen(false)} />
            </div>
          )}

          {showHealth && (
            <div className="fixed inset-x-3 bottom-16 z-40 md:absolute md:inset-x-auto md:bottom-auto md:right-3 md:top-3">
              <ProviderHealth providers={providers} mode={meta?.mode} realtime={realtime} fetchedAt={meta?.fetchedAt} pollSeconds={pollMs / 1000} now={now} onClose={() => setShowHealth(false)} />
            </div>
          )}

          <NearbyAlerts events={events} user={user} onAlert={setToast} />
      {toast && <div role="alert" className="absolute bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-lg bg-fg px-4 py-2 text-sm text-bg shadow-xl md:bottom-6">{toast}</div>}
          {!loading && !error && !history && events.length === 0 && failedProviders.length === incidentProviders.length && incidentProviders.length > 0 && (
            <div className="absolute inset-0 z-10 grid place-items-center p-6 text-center"><div className="rounded-xl border border-line bg-panel p-5 shadow-xl"><p className="font-semibold">No live data available</p><p className="mt-1 text-sm text-muted">All data providers are currently unreachable.</p></div></div>
          )}
        </main>
      </div>

      {/* ---------- Bottom nav (mobile) ---------- */}
      <nav aria-label="Primary mobile" className="fixed inset-x-0 bottom-0 z-40 flex h-14 border-t border-line bg-panel md:hidden">
        {navBtn("Map", ICONS.map, view === "map", () => { setView("map"); setShowFilters(false); })}
        {navBtn("Feed", ICONS.list, view === "feed", () => { setView("feed"); setShowFilters(false); setSelectedId(null); })}
        {navBtn("Nearby", ICONS.near, false, () => locate(true))}
        {navBtn(nFilters ? `Filters (${nFilters})` : "Filters", ICONS.filter, showFilters, () => setShowFilters((s) => !s))}
        {navBtn("History", ICONS.clock, historyOpen || !!history, () => { setHistoryOpen((o) => !o); setShowFilters(false); setSelectedId(null); })}
      </nav>
    </div>
  );
}
