import { statsAuthorized } from "@/lib/apikey";
import { pagesDaily, parseRange } from "@/lib/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/stats/pages?range=today|yesterday|7d|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
 * Header: x-api-key: <STATS_API_KEY>
 * All pages of all tenants, each with a zero-filled series per UTC calendar day.
 */
export async function GET(req: Request) {
  if (!statsAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const range = parseRange(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json({ range, timezone: "UTC", pages: await pagesDaily(range) });
}
