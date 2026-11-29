import { z } from "zod";
import { badRequest, handle, params } from "@/lib/api";
import { getRepository } from "@/lib/repository";

const schema = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() });

export async function GET(req: Request) {
  return handle(req, async () => {
    const parsed = schema.safeParse(params(req));
    if (!parsed.success) return badRequest(parsed.error.issues);
    const repo = getRepository();
    return Response.json({ statistics: await repo.statistics(parsed.data), mode: repo.mode }, { headers: { "cache-control": "public, s-maxage=60" } });
  });
}
