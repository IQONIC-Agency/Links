"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { apiKeys, db, tenants } from "@/db";
import { generateTenantKey } from "@/lib/apikey";
import { requireSuperadmin } from "@/lib/auth";

// Superadmin only: read-only stats API keys bound to one customer (tenant).

export type CreateKeyState = { error?: string; key?: string; name?: string; tenant?: string } | null;

/** Returns the plain key once, in the action result only (never in a URL, log or the database). */
export async function createApiKeyAction(_prev: CreateKeyState, form: FormData): Promise<CreateKeyState> {
  await requireSuperadmin();
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const tenantId = Number(form.get("tenant"));
  if (!name) return { error: "Name fehlt." };
  const [t] = Number.isInteger(tenantId) ? await db().select().from(tenants).where(eq(tenants.id, tenantId)).limit(1) : [];
  if (!t) return { error: "Bitte einen Kunden auswählen." };

  const { key, hash, prefix } = generateTenantKey();
  await db().insert(apiKeys).values({ name, tenantId, keyHash: hash, keyPrefix: prefix });
  revalidatePath("/admin/api-keys");
  return { key, name, tenant: t.name };
}

export async function toggleApiKeyAction(form: FormData) {
  await requireSuperadmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id)) return;
  await db().update(apiKeys).set({ disabled: sql`not ${apiKeys.disabled}` }).where(eq(apiKeys.id, id));
  revalidatePath("/admin/api-keys");
}
