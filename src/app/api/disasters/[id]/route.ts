import { handle } from "@/lib/api";
import { getRepository } from "@/lib/repository";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(req, async () => {
    const id = decodeURIComponent((await ctx.params).id);
    if (!/^[a-z0-9_]+:.{1,200}$/.test(id)) return Response.json({ error: "Invalid id" }, { status: 400 });
    const repo = getRepository();
    const found = await repo.get(id);
    if (!found) return Response.json({ error: "Incident not found", mode: repo.mode }, { status: 404 });
    return Response.json({ ...found, mode: repo.mode });
  });
}
