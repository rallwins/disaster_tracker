import { handle } from "@/lib/api";
import { AI_MODEL, isAiConfigured } from "@/lib/ai/llm";
import { interpretQuery } from "@/lib/ai/nlSearch";

export async function GET(req: Request) {
  return handle(
    req,
    async () => {
      if (!isAiConfigured()) return Response.json({ error: "AI features are not configured on this server" }, { status: 503 });
      const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
      if (!q || q.length > 300) return Response.json({ error: "Provide a question of 1 to 300 characters in q" }, { status: 400 });
      const filters = await interpretQuery(q);
      return Response.json({ filters, query: q, model: AI_MODEL });
    },
    10,
  );
}
