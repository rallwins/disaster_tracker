import { z } from "zod";
import { badRequest, handle, params } from "@/lib/api";
import { firmsConfig, getFireLayer } from "@/lib/providers/firms";

export const maxDuration = 30;

const schema = z.object({
  bbox: z
    .string()
    .transform((s) => s.split(",").map(Number))
    .refine((b) => b.length === 4 && b.every(Number.isFinite) && b[1] < b[3] && Math.abs(b[0]) <= 180 && Math.abs(b[2]) <= 180 && b[1] >= -90 && b[3] <= 90, "bbox must be west,south,east,north"),
  zoom: z.coerce.number().min(0).max(24),
});

export async function GET(req: Request) {
  return handle(req, async () => {
    if (!firmsConfig().configured) return Response.json({ error: "not_configured", detail: "FIRMS_MAP_KEY is not set on the server" }, { status: 503 });
    const parsed = schema.safeParse(params(req));
    if (!parsed.success) return badRequest(parsed.error.issues);
    const layer = await getFireLayer(parsed.data.bbox as [number, number, number, number], parsed.data.zoom);
    return Response.json(layer, { headers: { "cache-control": "public, s-maxage=600, stale-while-revalidate=900" } });
  }, 120);
}
