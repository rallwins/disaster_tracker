import "server-only";
import { rateLimit } from "./rateLimit";

/** Common wrapper: rate limit + uniform error responses (never leaks stack traces). */
export async function handle(req: Request, fn: () => Promise<Response>, limit = 60): Promise<Response> {
  const limited = rateLimit(req, limit);
  if (limited) return limited;
  try {
    return await fn();
  } catch (e) {
    console.error("[api]", new URL(req.url).pathname, e);
    return Response.json({ error: "Upstream data source error", detail: e instanceof Error ? e.message : undefined }, { status: 502 });
  }
}

export const badRequest = (issues: unknown) => Response.json({ error: "Invalid query", issues }, { status: 400 });

export const params = (req: Request) => Object.fromEntries(new URL(req.url).searchParams);
