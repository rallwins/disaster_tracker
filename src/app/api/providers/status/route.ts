import { handle } from "@/lib/api";
import { isIngestionConfigured } from "@/lib/db/supabase";
import { getRepository } from "@/lib/repository";

export async function GET(req: Request) {
  return handle(req, async () => {
    const repo = getRepository();
    return Response.json({
      mode: repo.mode,
      ingestionConfigured: isIngestionConfigured(),
      realtimeConfigured: !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      providers: await repo.providers(),
      checkedAt: new Date().toISOString(),
    });
  });
}
