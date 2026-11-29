import { timingSafeEqual } from "node:crypto";
import { getServiceClient, isIngestionConfigured } from "@/lib/db/supabase";
import { runIngestion } from "@/lib/ingest";

export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  // Vercel Cron sends "Authorization: Bearer <CRON_SECRET>".
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isIngestionConfigured())
    return Response.json({ error: "Ingestion not configured: set SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY" }, { status: 503 });
  const url = new URL(req.url);
  const results = await runIngestion(getServiceClient(), {
    force: url.searchParams.get("force") === "1",
    only: url.searchParams.get("providers")?.split(",").filter(Boolean),
  });
  const failed = results.filter((r) => r.status === "failed");
  return Response.json({ ranAt: new Date().toISOString(), results }, { status: failed.length && failed.length === results.filter((r) => r.status !== "skipped").length ? 502 : 200 });
}
