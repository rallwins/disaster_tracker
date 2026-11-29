"use client";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import { HAZARD_META, SEVERITY_META, type DisasterEvent, type HazardType } from "@/lib/types";

export type Basemap = "dark" | "light" | "satellite";

export interface FlyTarget {
  lat: number;
  lon: number;
  zoom?: number;
  nonce: number;
}

maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const GLYPHS = "https://tiles.basemaps.cartocdn.com/v/20261118-01/fonts/{fontstack}/{range}.pbf";

const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  glyphs: GLYPHS,
  sources: {
    esri: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 18,
      attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
    },
  },
  layers: [{ id: "esri", type: "raster", source: "esri" }],
};

const STYLES: Record<Basemap, string | StyleSpecification> = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  satellite: SATELLITE_STYLE,
};

/** Draws a white pictogram per hazard type on a transparent canvas (rendered on top of the severity-coloured disc). */
function drawGlyph(type: HazardType): ImageData {
  const s = 48;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d")!;
  g.scale(s / 24, s / 24);
  g.strokeStyle = g.fillStyle = "#fff";
  g.lineWidth = 2;
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  switch (type) {
    case "earthquake":
      g.moveTo(3, 12); g.lineTo(8, 12); g.lineTo(10.5, 5); g.lineTo(14, 19); g.lineTo(16, 12); g.lineTo(21, 12);
      g.stroke();
      break;
    case "flood":
    case "tsunami":
      for (const y of type === "flood" ? [9, 15] : [12]) {
        g.moveTo(3, y);
        g.bezierCurveTo(6, y - 4, 9, y + 4, 12, y);
        g.bezierCurveTo(15, y - 4, 18, y + 4, 21, y);
      }
      g.stroke();
      break;
    case "tropical_cyclone":
    case "hurricane_typhoon":
    case "tornado": {
      for (let a = 0; a < 4.4 * Math.PI; a += 0.2) {
        const r = 1 + a * 0.75;
        const x = 12 + r * Math.cos(a), y = 12 + r * Math.sin(a);
        if (a === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      break;
    }
    case "nuclear_accident":
      // Three rings around a centre point (trefoil-style marker).
      for (const [cx, cy] of [[12, 7.5], [8, 14.5], [16, 14.5]]) {
        g.moveTo(cx + 3.2, cy);
        g.arc(cx, cy, 3.2, 0, Math.PI * 2);
      }
      g.stroke();
      g.beginPath(); g.arc(12, 12, 1.2, 0, Math.PI * 2); g.fill();
      break;
    case "wildfire":
      g.moveTo(12, 3);
      g.bezierCurveTo(13, 8, 19, 10, 18, 16);
      g.bezierCurveTo(17.5, 20, 14.5, 21, 12, 21);
      g.bezierCurveTo(9, 21, 6, 19, 6, 15);
      g.bezierCurveTo(6, 12, 8.5, 11, 9, 8);
      g.bezierCurveTo(10.5, 9, 11, 10, 11, 11);
      g.bezierCurveTo(12.5, 9, 12.5, 6, 12, 3);
      g.fill();
      break;
    case "volcano":
      g.moveTo(3, 20); g.lineTo(9, 10); g.lineTo(15, 10); g.lineTo(21, 20); g.closePath(); g.fill();
      g.moveTo(8, 6); g.lineTo(8, 4); g.moveTo(12, 6); g.lineTo(12, 2); g.moveTo(16, 6); g.lineTo(16, 4);
      g.stroke();
      break;
    case "drought":
    case "extreme_heat":
      g.arc(12, 12, 4, 0, Math.PI * 2); g.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        g.moveTo(12 + 7 * Math.cos(a), 12 + 7 * Math.sin(a));
        g.lineTo(12 + 10 * Math.cos(a), 12 + 10 * Math.sin(a));
      }
      g.stroke();
      break;
    default:
      g.moveTo(12, 4); g.lineTo(12, 14); g.stroke();
      g.beginPath(); g.arc(12, 19, 1.6, 0, Math.PI * 2); g.fill();
  }
  return g.getImageData(0, 0, s, s);
}

function toGeoJSON(events: DisasterEvent[]) {
  return {
    type: "FeatureCollection" as const,
    features: events.map((e) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [e.longitude, e.latitude] },
      properties: {
        id: e.id,
        hazard: e.hazardType,
        severity: e.severity,
        rank: SEVERITY_META[e.severity].rank,
        title: e.title,
      },
    })),
  };
}

const SEV_COLOR_EXPR = [
  "match", ["get", "severity"],
  "critical", SEVERITY_META.critical.color,
  "high", SEVERITY_META.high.color,
  "moderate", SEVERITY_META.moderate.color,
  "low", SEVERITY_META.low.color,
  SEVERITY_META.unknown.color,
] as unknown as maplibregl.ExpressionSpecification;

const RANK_COLOR_EXPR = [
  "step", ["get", "maxRank"],
  SEVERITY_META.unknown.color, 1,
  SEVERITY_META.low.color, 2,
  SEVERITY_META.moderate.color, 3,
  SEVERITY_META.high.color, 4,
  SEVERITY_META.critical.color,
] as unknown as maplibregl.ExpressionSpecification;

export type FiresStatus = { state: "off" | "loading" | "ok" | "error"; detections?: number; message?: string };

/** Current viewport as [west, south, east, north] within valid ranges (west > east = crosses antimeridian). */
function viewportBbox(map: maplibregl.Map): [number, number, number, number] {
  const b = map.getBounds();
  const s = Math.max(-90, b.getSouth()), n = Math.min(90, b.getNorth());
  if (b.getEast() - b.getWest() >= 360) return [-180, s, 180, n];
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  return [wrap(b.getWest()), s, wrap(b.getEast()), n].map((v) => Math.round(v * 1000) / 1000) as [number, number, number, number];
}

interface Props {
  events: DisasterEvent[];
  selectedId: string | null;
  basemap: Basemap;
  fly: FlyTarget | null;
  /** Pixels of map covered by UI on each side, so selection centres in the visible area. */
  padding: { top: number; right: number; bottom: number; left: number };
  userLocation: { lat: number; lon: number } | null;
  onSelect: (id: string | null) => void;
  showFires?: boolean;
  onFiresStatus?: (s: FiresStatus) => void;
}

export default function MapView({ events, selectedId, basemap, fly, padding, userLocation, onSelect, showFires = false, onFiresStatus }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const latest = useRef({ events, selectedId, onSelect, showFires, onFiresStatus });
  useEffect(() => {
    latest.current = { events, selectedId, onSelect, showFires, onFiresStatus };
  });
  const loadFires = useRef<() => void>(() => {});
  const userMarker = useRef<maplibregl.Marker | null>(null);

  // One-time map creation
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: STYLES[basemap],
      center: [10, 20],
      zoom: window.innerWidth < 768 ? 1 : 1.6,
      minZoom: 0.8,
      maxPitch: 0,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 16, className: "dw-tooltip" });

    // ---- NASA FIRMS overlay (fetched per viewport; below incident markers)
    let firesTimer: ReturnType<typeof setTimeout> | undefined;
    let firesCtrl: AbortController | undefined;
    let firesData: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
    loadFires.current = () => {
      clearTimeout(firesTimer);
      if (!latest.current.showFires) return;
      firesTimer = setTimeout(async () => {
        firesCtrl?.abort();
        firesCtrl = new AbortController();
        const bbox = viewportBbox(map);
        latest.current.onFiresStatus?.({ state: "loading" });
        try {
          const r = await fetch(`/api/map/fires?bbox=${bbox.join(",")}&zoom=${Math.floor(map.getZoom())}`, { signal: firesCtrl.signal });
          const j = await r.json();
          if (!r.ok) throw new Error(j.detail || j.error || `HTTP ${r.status}`);
          firesData = j;
          (map.getSource("fires") as GeoJSONSource | undefined)?.setData(firesData);
          latest.current.onFiresStatus?.({ state: "ok", detections: j.meta?.detections });
        } catch (e) {
          if ((e as Error).name !== "AbortError") latest.current.onFiresStatus?.({ state: "error", message: (e as Error).message });
        }
      }, 350);
    };
    map.on("moveend", () => loadFires.current());

    const setup = () => {
      for (const h of Object.keys(HAZARD_META) as HazardType[])
        if (!map.hasImage(`hz-${h}`)) map.addImage(`hz-${h}`, drawGlyph(h), { pixelRatio: 2 });
      if (!map.getSource("fires")) {
        const vis = latest.current.showFires ? "visible" : "none";
        map.addSource("fires", { type: "geojson", data: firesData });
        map.addLayer({
          id: "fires-heat", type: "heatmap", source: "fires", maxzoom: 9, layout: { visibility: vis },
          paint: {
            "heatmap-weight": ["interpolate", ["linear"], ["get", "count"], 1, 0.3, 50, 1],
            "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, 0.6, 8, 1.5],
            "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, 4, 5, 14, 8, 20],
            "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.85, 9, 0],
            "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(0,0,0,0)", 0.2, "#fde047", 0.5, "#fb923c", 0.8, "#ef4444", 1, "#b91c1c"],
          },
        });
        map.addLayer({
          id: "fires-points", type: "circle", source: "fires", minzoom: 7, layout: { visibility: vis },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 2, 12, 5],
            "circle-color": "#ff6a00",
            "circle-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0, 8, 0.9],
            "circle-stroke-width": 0.5,
            "circle-stroke-color": "#3b0a00",
          },
        });
      }
      if (!map.getSource("events")) {
        map.addSource("events", {
          type: "geojson",
          data: toGeoJSON(latest.current.events),
          cluster: true,
          clusterRadius: 48,
          clusterMaxZoom: 6,
          clusterProperties: { maxRank: ["max", ["get", "rank"]] },
        });
        map.addLayer({
          id: "clusters", type: "circle", source: "events", filter: ["has", "point_count"],
          paint: {
            "circle-color": RANK_COLOR_EXPR,
            "circle-opacity": 0.9,
            "circle-radius": ["step", ["get", "point_count"], 16, 10, 20, 50, 26, 200, 32],
            "circle-stroke-width": 2, "circle-stroke-color": "#ffffff",
          },
        });
        map.addLayer({
          id: "cluster-count", type: "symbol", source: "events", filter: ["has", "point_count"],
          layout: { "text-field": "{point_count_abbreviated}", "text-font": ["Montserrat SemiBold", "Open Sans Bold"], "text-size": 13, "text-allow-overlap": true },
          paint: { "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,.45)", "text-halo-width": 1 },
        });
        map.addLayer({
          id: "selected-ring", type: "circle", source: "events",
          filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "id"], latest.current.selectedId ?? ""]],
          paint: { "circle-radius": 22, "circle-color": "rgba(255,255,255,0.15)", "circle-stroke-width": 3, "circle-stroke-color": "#ffffff" },
        });
        map.addLayer({
          id: "points", type: "circle", source: "events", filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": SEV_COLOR_EXPR,
            "circle-radius": ["+", 10, ["*", ["get", "rank"], 1.5]],
            "circle-stroke-width": 2, "circle-stroke-color": "#ffffff",
          },
        });
        map.addLayer({
          id: "point-icons", type: "symbol", source: "events", filter: ["!", ["has", "point_count"]],
          layout: { "icon-image": ["concat", "hz-", ["get", "hazard"]], "icon-size": 0.62, "icon-allow-overlap": true },
        });
      }
    };
    map.on("style.load", setup);

    map.on("click", "clusters", async (e) => {
      const f = map.queryRenderedFeatures(e.point, { layers: ["clusters"] })[0];
      if (!f) return;
      const src = map.getSource("events") as GeoJSONSource;
      const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: zoom + 0.5 });
    });
    const pick = (e: maplibregl.MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) latest.current.onSelect(id);
    };
    map.on("click", "points", pick);
    map.on("click", "point-icons", pick);
    map.on("click", (e) => {
      if (!map.queryRenderedFeatures(e.point, { layers: ["points", "clusters"].filter((l) => map.getLayer(l)) }).length)
        latest.current.onSelect(null);
    });
    for (const l of ["clusters", "points", "point-icons"]) {
      map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", l, () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });
    }
    if (window.matchMedia("(hover: hover)").matches) {
      map.on("mousemove", "points", (e) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        const div = document.createElement("div");
        const b = document.createElement("strong");
        b.textContent = p.title;
        const s = document.createElement("div");
        s.textContent = `${HAZARD_META[p.hazard as HazardType]?.label ?? p.hazard} · ${SEVERITY_META[p.severity as keyof typeof SEVERITY_META]?.label ?? p.severity}`;
        div.append(b, s);
        popup.setLngLat((e.features![0].geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(div).addTo(map);
      });
    }
    return () => {
      clearTimeout(firesTimer);
      firesCtrl?.abort();
      popup.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Basemap switch (style.load re-adds our layers)
  const firstStyle = useRef(true);
  useEffect(() => {
    if (firstStyle.current) { firstStyle.current = false; return; }
    mapRef.current?.setStyle(STYLES[basemap]);
  }, [basemap]);

  // FIRMS overlay toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const l of ["fires-heat", "fires-points"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", showFires ? "visible" : "none");
    if (showFires) loadFires.current();
    else latest.current.onFiresStatus?.({ state: "off" });
  }, [showFires]);

  // Data updates
  useEffect(() => {
    const src = mapRef.current?.getSource("events") as GeoJSONSource | undefined;
    src?.setData(toGeoJSON(events));
  }, [events]);

  // Selection highlight
  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("selected-ring"))
      map.setFilter("selected-ring", ["all", ["!", ["has", "point_count"]], ["==", ["get", "id"], selectedId ?? ""]]);
  }, [selectedId]);

  // Fly-to
  useEffect(() => {
    if (!fly || !mapRef.current) return;
    mapRef.current.flyTo({ center: [fly.lon, fly.lat], zoom: fly.zoom ?? 6, padding, duration: 1200, essential: true });
    // padding intentionally read at fly time only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fly]);

  // User location marker
  useEffect(() => {
    userMarker.current?.remove();
    userMarker.current = null;
    if (!userLocation || !mapRef.current) return;
    const d = document.createElement("div");
    d.className = "dw-user-dot";
    d.setAttribute("aria-label", "Your location");
    userMarker.current = new maplibregl.Marker({ element: d }).setLngLat([userLocation.lon, userLocation.lat]).addTo(mapRef.current);
  }, [userLocation]);

  // MapLibre forces position:relative on its container, so the sized wrapper is separate.
  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" role="application" aria-label="Interactive global disaster map" data-testid="map" />
    </div>
  );
}
