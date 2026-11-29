import { handle } from "@/lib/api";
import { generateBrief, readCachedBrief, storeBrief } from "@/lib/ai/brief";
import { AI_MODEL, isAiConfigured } from "@/lib/ai/llm";
import { getRepository } from "@/lib/repository";

// Briefs cost real money: a tight per-IP limit on top of the shared wrapper.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(
    req,
    async () => {
      if (!isAiConfigured()) return Response.json({ error: "AI features are not configured on this server" }, { status: 503 });
      const id = decodeURIComponent((await ctx.params).id);
      if (!/^[a-z0-9_]+:.{1,200}$/.test(id)) return Response.json({ error: "Invalid id" }, { status: 400 });

      const repo = getRepository();
      const found = await repo.get(id);
      if (!found) return Response.json({ error: "Incident not found", mode: repo.mode }, { status: 404 });

      const cached = await readCachedBrief(id);
      if (cached) return Response.json({ brief: cached, cached: true, mode: repo.mode });

      const providers = await repo.providers();
      const providerName = providers.find((p) => p.providerId === found.event.providerId)?.name ?? found.event.providerId;
      const brief = await generateBrief(found.event, providerName);
      await storeBrief(id, brief);
      return Response.json({ brief, cached: false, model: AI_MODEL, mode: repo.mode });
    },
    10,
  );
}
