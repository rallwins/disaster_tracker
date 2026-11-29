# DisasterAWARE Live Risk Map vs. DisasterWatch AI — Functionality Comparison

Method: automated inspection of the **public, unauthenticated** pages with Playwright (Chromium, desktop 1440×900 and mobile 390×844) on 2026-11-29. Pages inspected:

- `https://explore.disasteraware.com/risk-map/live/` — a marketing landing page that embeds the map in an iframe.
- `https://explore.disasteraware.com/active-map.html` — the embedded full-screen map itself.

Only publicly visible behaviour was observed. No source code, assets, branding or data were copied or reused. Note: the Playwright MCP server was not connected in this session, so the Playwright library was driven directly via Node scripts (same engine).

## 1. What the reference does (observed)

| Area | Observation |
|---|---|
| Map engine | Leaflet, Esri raster tiles (`server.arcgisonline.com`), data from a PDC static host. |
| Markers | Large translucent circles, coloured per hazard type, sized by an unknown attribute. No clustering — dense regions (US, Europe, Japan) become overlapping blobs. |
| Hazard filter | One panel of 16 hazard checkboxes with live counts, "Show all / Hide all", plus a "Zones" polygon toggle. |
| Basemaps | Four buttons: Streets, Light, OpenStreetMap, Dark. |
| Selection | Click → Leaflet popup: title, hazard, severity label (e.g. *ADVISORY*), started, updated, truncated description ("Event Summa…"). |
| Hover | Tooltip: title · hazard · severity. |
| Freshness | Single "Updated: … UTC" line in the filter card. |
| Mobile | Same card at 390px wide covers ~75% of the map; the map is letterboxed in the lower part of the screen, no bottom navigation, no sheet. |
| Landing page | Heavy marketing; the actual map sits behind an "Open full-screen map" link. |

## 2. Features worth implementing (and doing better)

1. **Live hazard counts next to each filter** — implemented, and counts follow the *other* active filters.
2. **Per-hazard on/off with Show/Hide all** — implemented as compact chips (+ "Clear all").
3. **Basemap switcher incl. dark/light** — implemented (dark, light, satellite).
4. **Hover tooltip + click detail** — implemented; detail is a full panel, not a truncated popup.
5. **Last-updated indicator** — implemented, expanded to per-provider status.
6. **Hazard polygons / zones** — planned (GDACS exposes polygon geometry; Phase 3).

## 3. UX problems in the reference we fix

| Problem | Our approach |
|---|---|
| No search of any kind (no place search, no incident search). | Header search: filters incidents by text **and** "Go to place" geocoding. |
| No incident list — the only way to find an event is to hunt for a blob. | Sortable feed (recent / severity / nearest) synced with the map and filters. |
| Overlapping un-clustered circles hide events. | Server-light clustering at low zoom, individual severity-coloured icon markers at high zoom. |
| Colour is the only encoding (hazard colour; severity only in text after clicking). | Severity = colour **and** label; hazard = distinct glyph; size = magnitude where known. Persistent legend. |
| Popup truncates the description. | Right-side panel (desktop) / bottom sheet (mobile) with full text, coordinates, four distinct timestamps, source link, provenance. |
| No severity, date, provider, or status filters. | Severity, time window, status, provider and hazard filters with active chips and result counts. |
| Mobile: filter card blocks the map; no touch-sized controls. | Dedicated mobile layout: full-screen map, compact top bar, bottom nav, filter sheet, incident bottom sheet, one-tap Nearby. |
| Unclear data provenance. | Every incident shows provider, verification level (official / provider-reported / preliminary), and how severity was derived. |
| No error / stale / offline handling visible. | Provider-unavailable banners, stale-data warning, offline banner, loading skeletons, empty states. |
| Marketing page gates the map. | App opens directly on the map. |

## 4. Additional features that make DisasterWatch AI easier to use

- **Locate me / Nearby** — one tap sorts by distance and flies to the user (permission-gated).
- **Auto-fit on select** with padding that accounts for the panel/sheet so the marker is never hidden.
- **Shareable state in URL** (selected incident, filters) — planned.
- **Provider health strip** — which feeds are live, how old, how many events.
- **Keyboard accessibility** — feed items and filters are real buttons with visible focus; Esc closes the panel.
- **AI layer (later phases)** — summaries, natural-language search, preparedness guidance, always labelled as AI interpretation, never as an official warning.

## 5. Out of scope / will not be copied

Reference branding, proprietary hazard scoring ("ADVISORY/WARNING" taxonomy and its risk models), PDC data feeds, and imagery. We use only open/authorised providers (USGS, GDACS; NASA FIRMS with an API key in a later phase).
