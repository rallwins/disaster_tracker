import { firmsConfig } from "@/lib/providers/firms";
import { ADAPTERS } from "@/lib/providers/registry";
import { HAZARD_META } from "@/lib/types";

// Only layers backed by a configured provider are listed as available.
export async function GET() {
  const hazards = [...new Set(ADAPTERS.flatMap((a) => a.hazards))];
  const firms = firmsConfig();
  return Response.json({
    basemaps: [
      { id: "dark", label: "Dark" },
      { id: "light", label: "Light" },
      { id: "satellite", label: "Satellite" },
    ],
    hazardLayers: hazards.map((h) => ({ id: h, label: HAZARD_META[h].label, providers: ADAPTERS.filter((a) => a.hazards.includes(h)).map((a) => a.id) })),
    overlays: [
      {
        id: "fires",
        label: "Active fire detections (NASA FIRMS)",
        available: firms.configured,
        source: firms.configured ? firms.source : undefined,
        reason: firms.configured ? undefined : "FIRMS_MAP_KEY not configured on the server",
      },
    ],
    unavailable: ["population_density", "terrain", "cyclone_tracks"],
  });
}
