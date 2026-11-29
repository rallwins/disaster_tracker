import { z } from "zod";
import { badRequest, handle, params } from "@/lib/api";
import { dedupeEvents } from "@/lib/dedupe";
import { HAZARD_VALUES } from "@/lib/filters";
import { ADAPTERS } from "@/lib/providers/registry";
import { validateEvents } from "@/lib/validation";

export const maxDuration = 60;
const MAX_DAYS = 31;

const schema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    hazards: z.string().optional().transform((s) => (s ? s.split(",").filter(Boolean) : [])).pipe(z.array(z.enum(HAZARD_VALUES))),
    minMagnitude: z.coerce.number().min(2.5).max(9).default(4.5),
  })
  .refine((q) => q.from <= q.to, "from must be on or before to")
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 864e5 <= MAX_DAYS, `range must be ${MAX_DAYS} days or less`)
  .refine((q) => Date.parse(q.from) <= Date.now(), "from must not be in the future");

/** Historical events come from the providers' own archives (USGS FDSN, GDACS SEARCH), not from the live feeds. */
export async function GET(req: Request) {
  return handle(req, async () => {
    const parsed = schema.safeParse(params(req));
    if (!parsed.success) return badRequest(parsed.error.issues);
    const { from, to, hazards, minMagnitude } = parsed.data;
    const range = { from: new Date(`${from}T00:00:00Z`), to: new Date(Math.min(Date.parse(`${to}T23:59:59Z`), Date.now())), hazards, minMagnitude };
    const now = new Date();
    // Each archive gets a hard deadline so one slow provider can't stall the others.
    const DEADLINE_MS = 20_000;
    const settled = await Promise.all(
      ADAPTERS.filter((a) => a.fetchHistory).map(async (a) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`archive did not respond within ${DEADLINE_MS / 1000} s`)), DEADLINE_MS);
        });
        try {
          const events = await Promise.race([a.fetchHistory!(range, now), deadline]);
          return { providerId: a.id, ok: true, count: events.length, events };
        } catch (e) {
          return { providerId: a.id, ok: false, error: e instanceof Error ? e.message : "failed", count: 0, events: [] };
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    const { valid } = validateEvents(dedupeEvents(settled.flatMap((s) => s.events)));
    valid.sort((a, b) => Date.parse(b.eventTimestamp) - Date.parse(a.eventTimestamp));
    return Response.json(
      {
        range: { from: range.from.toISOString(), to: range.to.toISOString(), minMagnitude },
        events: valid.map((e) => ({ ...e, raw: undefined })),
        providers: settled.map((s) => ({ providerId: s.providerId, ok: s.ok, error: s.error, count: s.count })),
        notes: [`USGS: earthquakes M${minMagnitude}+ from the FDSN archive.`, "GDACS: events listed by the GDACS SEARCH API (up to 500)."],
      },
      { headers: { "cache-control": "public, s-maxage=3600" } },
    );
  }, 20);
}
