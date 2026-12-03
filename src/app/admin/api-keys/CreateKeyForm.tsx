"use client";

import { useActionState } from "react";
import { createApiKeyAction } from "./actions";

export function CreateKeyForm({ tenants }: { tenants: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(createApiKeyAction, null);
  return (
    <>
      {state?.key ? (
        <div className="adm-card" style={{ borderColor: "#c90" }}>
          <p>
            <strong>Schlüssel „{state.name}“ für {state.tenant}.</strong> Er wird nur jetzt angezeigt und nirgends gespeichert.
            Kopieren und direkt an den Kunden weitergeben (nicht per Chat oder Instagram-DM, am besten Passwort-Manager).
          </p>
          <input type="text" readOnly value={state.key} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "monospace", width: "100%" }} />
        </div>
      ) : null}
      {state?.error ? <div className="adm-card" style={{ color: "#c22" }}>{state.error}</div> : null}
      <form action={action} className="adm-card row" style={{ marginTop: 12 }}>
        <div className="field">
          <label>Name (wofür?)</label>
          <input type="text" name="name" required placeholder="z. B. Maho CRM" autoComplete="off" />
        </div>
        <div className="field">
          <label>Kunde (sieht nur dessen Seiten)</label>
          <select name="tenant" required defaultValue="">
            <option value="" disabled>
              Kunde wählen
            </option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: "0 0 auto" }}>
          <button className="primary" type="submit" disabled={pending}>
            {pending ? "Erzeuge…" : "Schlüssel anlegen"}
          </button>
        </div>
      </form>
    </>
  );
}
