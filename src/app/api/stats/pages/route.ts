import { statsCaller } from "@/lib/apikey";
import { pagesDaily, parseRange, parseRangeStrict, rangeLength, tenantPagesDaily } from "@/lib/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Longest range a tenant key may fetch in one call. */
const TENANT_MAX_DAYS = 92;

/**
 * GET /api/stats/pages?range=today|yesterday|7d|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
 * Header: x-api-key
 * - STATS_API_KEY (internal): all pages of all tenants, zero-filled series per UTC calendar day.
 * - tenant key (api_keys): only that tenant's pages, no crm_id, only days with data,
 *   clicks per button in `targets`, at most 92 days. Invalid range -> 400 (no silent 7d fallback);
 *   from/to alone imply custom. Other query parameters are ignored.
 */
export async function GET(req: Request) {
  const caller = await statsCaller(req);
  if (!caller) return Response.json({ error: "unauthorized" }, { status: 401 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);

  if (caller.kind === "internal") {
    const range = parseRange(sp);
    return Response.json({ range, timezone: "UTC", pages: await pagesDaily(range) });
  }

  const parsed = parseRangeStrict(sp);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const range = parsed.range;

  if (rangeLength(range) > TENANT_MAX_DAYS) {
    return Response.json({ error: `range too long (max ${TENANT_MAX_DAYS} days)` }, { status: 400 });
  }
  return Response.json({ range, timezone: "UTC", pages: await tenantPagesDaily(range, caller.tenantId) });
}
