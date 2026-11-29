import { badRequest, handle, params } from "@/lib/api";
import { querySchema } from "@/lib/filters";
import { getRepository } from "@/lib/repository";

export async function GET(req: Request) {
  return handle(req, async () => {
    const parsed = querySchema.safeParse(params(req));
    if (!parsed.success) return badRequest(parsed.error.issues);
    const r = await getRepository().search(parsed.data);
    return Response.json(
      { events: r.events, meta: { total: r.total, limit: parsed.data.limit, offset: parsed.data.offset, fetchedAt: r.fetchedAt, providers: r.providers, mode: r.mode } },
      { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  });
}
