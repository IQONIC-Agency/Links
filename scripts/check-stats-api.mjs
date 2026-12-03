// Abnahme der Stats-API gegen die echte Instanz (nach dem Deploy).
//
//   LINKHUB_URL=https://links-eight-wheat.vercel.app \
//   STATS_API_KEY=<interner Schlüssel> TENANT_KEY=<Kunden-Schlüssel> \
//   node scripts/check-stats-api.mjs [from=2026-11-02] [to=2026-12-02]
//
// Schlüssel nur als Umgebungsvariable übergeben; das Skript gibt sie nie aus.
const BASE = (process.env.LINKHUB_URL ?? "").replace(/\/$/, "");
const INTERNAL = process.env.STATS_API_KEY ?? "";
const TENANT = process.env.TENANT_KEY ?? "";
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=")));
const FROM = args.from ?? "2026-11-02";
const TO = args.to ?? "2026-12-02";
if (!BASE || !INTERNAL || !TENANT) {
  console.error("LINKHUB_URL, STATS_API_KEY und TENANT_KEY setzen.");
  process.exit(2);
}

async function call(path, key, method = "GET") {
  const t = Date.now();
  const r = await fetch(BASE + path, { method, headers: key ? { "x-api-key": key } : {} });
  let body = null;
  try {
    body = await r.json();
  } catch {}
  return { status: r.status, body, ms: Date.now() - t };
}

let failed = 0;
function check(name, pass, detail) {
  if (!pass) failed++;
  console.log(`${pass ? "OK  " : "FAIL"}  ${name}  (${detail})`);
}
const sum = (pages, f) => pages.reduce((a, p) => a + p.daily.reduce((b, d) => b + d[f], 0), 0);
const fmt = (n) => n.toLocaleString("de-DE");

// 1. Kunden-Schlüssel, 30 Tage
const t30 = await call("/api/stats/pages?range=30d", TENANT);
check("Kunden-Schlüssel 30d antwortet", t30.status === 200, `Status ${t30.status}, ${t30.ms} ms`);
if (t30.status !== 200) process.exit(1);
const ids = new Set(t30.body.pages.map((p) => p.page_id));
console.log(`      ${ids.size} Seiten auf ${[...new Set(t30.body.pages.map((p) => p.domain))].join(", ")}`);
console.log("      -> mit der Seitenzahl des Kunden unter /admin/accounts vergleichen");
check("30d unter 5 s", t30.ms < 5000, `${t30.ms} ms`);
check("kein crm_id im Kunden-Abruf", t30.body.pages.every((p) => !("crm_id" in p)), "alle Seiten");
check(
  "neue Felder domain/path/url/note da",
  t30.body.pages.every((p) => ["domain", "path", "url", "note", "slug"].every((k) => k in p)),
  "alle Seiten",
);
check("Zeitzone UTC", t30.body.timezone === "UTC", t30.body.timezone);

// 2. Zeitraum aus dem CRM-Vergleich, gegen den internen Schlüssel
const q = `/api/stats/pages?range=custom&from=${FROM}&to=${TO}`;
const [tc, ic] = await Promise.all([call(q, TENANT), call(q, INTERNAL)]);
const own = ic.body.pages.filter((p) => ids.has(p.page_id));
check("intern sieht dieselben Seiten des Kunden", own.length === ids.size, `${own.length} / ${ids.size}`);
for (const f of ["views", "clicks", "u_views", "u_clicks"]) {
  check(`Summe ${f} ${FROM}..${TO} gleich wie intern`, sum(tc.body.pages, f) === sum(own, f), `${fmt(sum(tc.body.pages, f))} / ${fmt(sum(own, f))}`);
}
const withCrm = own.filter((p) => p.crm_id);
console.log(
  `      Seiten mit CRM-ID: ${withCrm.length}, Aufrufe ${fmt(sum(withCrm, "views"))}, Klicks ${fmt(sum(withCrm, "clicks"))}` +
    `  -> CRM 02.12.: 35 Seiten, 69.234 Aufrufe, 59.117 Klicks`,
);
const days = new Map();
for (const p of tc.body.pages) for (const d of p.daily) days.set(d.day, (days.get(d.day) ?? 0) + d.views);
const [lastDay, lastViews] = [...days.entries()].sort().at(-1) ?? ["-", 0];
console.log(`      Aufrufe am ${lastDay} (UTC): ${fmt(lastViews)}  -> mit /admin/stats für diesen Tag vergleichen (gleich nur bei STATS_TIMEZONE=UTC)`);
check(
  "targets je Tag summieren zu clicks",
  tc.body.pages.every((p) => p.daily.every((d) => d.targets.reduce((a, t) => a + t.clicks, 0) === d.clicks)),
  "alle Tage",
);

// 3. fremde Parameter ändern nichts
for (const extra of ["crm_id=x", "tenant=1", "tenant_id=1", "page=1"]) {
  const r = await call(`/api/stats/pages?range=30d&${extra}`, TENANT);
  const same = r.status === 200 && r.body.pages.length === ids.size && r.body.pages.every((p) => ids.has(p.page_id));
  check(`fremder Parameter ${extra} liefert nichts Fremdes`, same, `${r.body?.pages?.length} Seiten`);
}
const st = await call("/api/stats?range=7d", TENANT);
check("Kunden-Schlüssel auf /api/stats gesperrt", st.status === 403, `Status ${st.status}`);

// 4. falscher Schlüssel
for (const [n, k] of [["falsch", "lhk_falsch"], ["leer", ""]]) {
  const r = await call("/api/stats/pages?range=7d", k);
  check(`Schlüssel ${n} -> 401`, r.status === 401, `Status ${r.status}`);
}
console.log("      gesperrten Schlüssel prüfen: in /admin/api-keys sperren, dann TENANT_KEY damit erneut laufen lassen (erster Abruf muss 401 sein)");

// 5. interner Schlüssel, 7 Tage
const i7 = await call("/api/stats/pages?range=7d", INTERNAL);
const need = ["page_id", "slug", "crm_id", "title", "destination_url", "daily", "domain"];
check("intern 7d: alle bisherigen Felder da", i7.body.pages.every((p) => need.every((k) => k in p)), `${i7.body.pages.length} Seiten`);
check("intern 7d: daily mit Nullen aufgefüllt (7 Tage)", i7.body.pages.every((p) => p.daily.length === 7), "alle Seiten");

// 6. schreibende Aufrufe
for (const m of ["POST", "PUT", "DELETE"]) {
  const r = await call("/api/stats/pages", TENANT, m);
  check(`${m} abgelehnt`, r.status >= 400 && r.status < 500, `Status ${r.status}`);
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen.` : "\nAlle Prüfungen OK.");
process.exit(failed ? 1 : 0);
