import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { apiKeys, db } from "@/db";

/**
 * Who is calling the stats API:
 * - "internal": STATS_API_KEY from the environment, sees every tenant (owner's CRM).
 * - "tenant": a read-only key from the api_keys table, bound to exactly one tenant.
 *   The tenant comes from the key only, never from request parameters.
 */
export type StatsCaller = { kind: "internal" } | { kind: "tenant"; tenantId: number; keyId: number };

/** Prefix of tenant keys; also tells them apart from STATS_API_KEY at a glance. */
export const TENANT_KEY_PREFIX = "lhk_";

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** New tenant key: prefix + 32 random bytes (base64url). Returns the plain key once. */
export function generateTenantKey(): { key: string; hash: string; prefix: string } {
  const key = TENANT_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, hash: hashApiKey(key), prefix: key.slice(0, TENANT_KEY_PREFIX.length + 6) };
}

function isInternalKey(given: string): boolean {
  const expected = process.env.STATS_API_KEY;
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** null = no valid key (wrong, unknown or disabled) -> 401. */
export async function statsCaller(req: Request): Promise<StatsCaller | null> {
  const given = req.headers.get("x-api-key") ?? "";
  if (!given) return null;
  if (isInternalKey(given)) return { kind: "internal" };
  if (!given.startsWith(TENANT_KEY_PREFIX) || given.length > 200) return null;

  // Lookup by hash: the stored value is not the secret, so a plain equality match is fine.
  const [row] = await db()
    .select({ id: apiKeys.id, tenantId: apiKeys.tenantId })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hashApiKey(given)), eq(apiKeys.disabled, false)))
    .limit(1);
  if (!row) return null;

  // Last use, at most once a minute per key so frequent polling does not write on every call.
  await db()
    .update(apiKeys)
    .set({ lastUsedAt: sql`now()` })
    .where(and(eq(apiKeys.id, row.id), sql`(${apiKeys.lastUsedAt} is null or ${apiKeys.lastUsedAt} < now() - interval '1 minute')`));

  return { kind: "tenant", tenantId: row.tenantId, keyId: row.id };
}
