import { asc, desc, eq } from "drizzle-orm";
import { apiKeys, db, tenants } from "@/db";
import { requireSuperadmin } from "@/lib/auth";
import { toggleApiKeyAction } from "./actions";
import { CreateKeyForm } from "./CreateKeyForm";

export const dynamic = "force-dynamic";

export default async function ApiKeysPage() {
  await requireSuperadmin();
  const [tenantRows, keyRows] = await Promise.all([
    db().select({ id: tenants.id, name: tenants.name }).from(tenants).orderBy(asc(tenants.name)),
    db()
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.keyPrefix,
        disabled: apiKeys.disabled,
        lastUsedAt: apiKeys.lastUsedAt,
        createdAt: apiKeys.createdAt,
        tenant: tenants.name,
      })
      .from(apiKeys)
      .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
      .orderBy(desc(apiKeys.createdAt)),
  ]);

  return (
    <>
      <h1>API-Schlüssel</h1>
      <p className="muted">
        Lesezugang auf <code>GET /api/stats/pages</code> für genau einen Kunden. Der Schlüssel sieht nur die Seiten dieses Kunden,
        ohne CRM-ID, und kann nichts ändern. Gespeichert wird nur ein Hash. Verloren? Sperren und neu anlegen.
      </p>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Kunde</th>
            <th>Schlüssel beginnt mit</th>
            <th>Angelegt</th>
            <th>Zuletzt genutzt</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {keyRows.map((k) => (
            <tr key={k.id} style={k.disabled ? { opacity: 0.5 } : undefined}>
              <td>{k.name}</td>
              <td>{k.tenant}</td>
              <td>
                <code>{k.prefix}…</code>
              </td>
              <td className="muted">{k.createdAt.toLocaleString("de-DE")}</td>
              <td className="muted">{k.lastUsedAt ? k.lastUsedAt.toLocaleString("de-DE") : "nie"}</td>
              <td>
                <form action={toggleApiKeyAction}>
                  <input type="hidden" name="id" value={k.id} />
                  <button type="submit" className={k.disabled ? "" : "danger"}>
                    {k.disabled ? "Entsperren" : "Sperren"}
                  </button>
                </form>
              </td>
            </tr>
          ))}
          {keyRows.length === 0 ? (
            <tr>
              <td colSpan={6} className="muted">
                Noch keine Schlüssel.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <CreateKeyForm tenants={tenantRows} />
    </>
  );
}
