// Best-effort in-memory fixed-window limiter. On serverless each instance has its own
// counters, so this only blunts bursts; use Vercel WAF / Upstash for hard limits (Phase 5).
const hits = new Map<string, { n: number; reset: number }>();

/** E2E tests share one client address; they set RATE_LIMIT_MULTIPLIER to avoid tripping limits. Unset = 1. */
const multiplier = Math.max(1, Number(process.env.RATE_LIMIT_MULTIPLIER) || 1);

export function rateLimit(req: Request, baseLimit = 60, windowMs = 60_000): Response | null {
  const limit = baseLimit * multiplier;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { n: 1, reset: now + windowMs });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return null;
  }
  if (++h.n > limit)
    return Response.json({ error: "Too many requests" }, { status: 429, headers: { "retry-after": String(Math.ceil((h.reset - now) / 1000)) } });
  return null;
}
