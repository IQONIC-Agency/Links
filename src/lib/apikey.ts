import "server-only";
import { timingSafeEqual } from "node:crypto";

/** x-api-key against STATS_API_KEY; unset key = stats API disabled. */
export function statsAuthorized(req: Request): boolean {
  const expected = process.env.STATS_API_KEY;
  if (!expected) return false;
  const a = Buffer.from(req.headers.get("x-api-key") ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
