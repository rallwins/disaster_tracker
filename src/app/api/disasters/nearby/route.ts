import { z } from "zod";
import { badRequest, handle, params } from "@/lib/api";
import { querySchema } from "@/lib/filters";
import { getRepository } from "@/lib/repository";

const nearbySchema = querySchema.extend({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(5000).default(500),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function GET(req: Request) {
  return handle(req, async () => {
    const parsed = nearbySchema.safeParse(params(req));
    if (!parsed.success) return badRequest(parsed.error.issues);
    const r = await getRepository().search({ ...parsed.data, sort: "nearest" });
    return Response.json({
      origin: { lat: parsed.data.lat, lon: parsed.data.lon },
      radiusKm: parsed.data.radiusKm,
      events: r.events,
      meta: { total: r.total, fetchedAt: r.fetchedAt, mode: r.mode },
    });
  });
}
