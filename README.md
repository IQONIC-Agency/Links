# link-hub

Eigener Link-in-Bio-Dienst: mehrere Custom Domains, Seiten pro `domain/slug`, Editor, Länder- und VPN-Block, 18+-Age-Gate, maskierte Links, Absprung aus dem Instagram/Threads-Browser und Stats.

**Stack:** Next.js 15 (App Router) auf Vercel · Neon Postgres (Drizzle ORM) · Vercel Blob · proxycheck.io · sharp

---

## Deploy (Vercel + Neon + Blob)

1. **Repo auf GitHub pushen** und in Vercel importieren (*Add New → Project*). Jeder Push auf `main` deployt automatisch.
2. **Neon anbinden:** Vercel → Projekt → *Storage → Create → Neon*. Setzt `DATABASE_URL` automatisch.
3. **Blob anbinden:** Vercel → Projekt → *Storage → Create → Blob*. Setzt `BLOB_READ_WRITE_TOKEN` automatisch.
4. **Restliche ENV-Variablen** setzen (siehe unten), dann *Redeploy*.
5. **Datenbank-Tabellen** werden bei jedem Deploy automatisch angelegt bzw. aktualisiert (`scripts/migrate-on-build.mjs` läuft vor `next build`). Nichts zu tun.
6. **Skew Protection aktivieren:** Vercel → Projekt → *Settings → Advanced → Skew Protection* einschalten. Verhindert, dass Besucher während eines Deploys alte HTML-Seiten mit neuen JS-Dateien mischen (kaputte Buttons).
7. `https://<deine-domain>/admin` öffnen, mit `ADMIN_USER`/`ADMIN_PASSWORD` anmelden (Haupt-Admin).

### Kunden und Logins

- **Haupt-Admin** = `ADMIN_USER`/`ADMIN_PASSWORD` aus den ENV-Variablen. Sieht alles, legt unter *Kunden & Logins* Kunden und Logins an. Weitere Haupt-Admins sind als Login mit „Haupt-Admin (sieht alles)“ möglich.
- **Kunde** = ein Konto mit eigenen Domains, Seiten und Stats. Logins eines Kunden sehen nur dessen Daten. Jede Aktion prüft das serverseitig, nicht nur die Oberfläche.
- Login per E-Mail + Passwort (scrypt-Hash), Session-Cookie 14 Tage, signiert mit `AUTH_SECRET` (sonst abgeleitet aus `VISITOR_SALT`). Nach 10 Fehlversuchen pro E-Mail oder IP ist 15 Minuten Pause.
- Passwort ändern, Sperren oder „Auf allen Geräten abmelden“ beendet sofort alle alten Sessions. Haupt-Login: `ADMIN_PASSWORD` in Vercel ändern und neu deployen.

### Custom Domains

Kunden tragen ihre Domain selbst unter *Domains* ein. Der Server meldet sie über die Vercel-API am Projekt an und zeigt die DNS-Einträge, die der Kunde bei seinem Anbieter setzen muss: ein `A`-Eintrag `@` auf Vercels allgemeine IP (nicht den projektspezifischen CNAME, der alle Kundendomains als zusammengehörig verraten würde), plus bei Bedarf ein `TXT`-Eintrag zur Bestätigung. Bei Cloudflare den Proxy aus (graue Wolke). „Prüfen“ fragt Vercel erneut.

Ohne `VERCEL_TOKEN`/`VERCEL_PROJECT_ID` werden Domains nur gespeichert und müssen von Hand in Vercel → *Settings → Domains* eingetragen werden.

Seiten gibt es nur auf Domains des eigenen Kontos, als `domain + slug`, z. B. `meinlink.de/anna`. `www.` und Port werden ignoriert, `www.meinlink.de/anna` = `meinlink.de/anna`.

**Sicherheit des Vercel-Tokens:** Vercel-Tokens gelten für ein ganzes Team. Liegt das Projekt in einem Team mit anderen Projekten, kann der Token technisch auch diese ändern. Für saubere Trennung das Projekt in ein eigenes Vercel-Team verschieben und den Token nur für dieses Team erstellen.

Tipp: eine eigene Admin-Domain (z. B. `admin.meinlink.de`) anlegen und `ADMIN_HOST` darauf setzen. Dann ist `/admin` auf den öffentlichen Link-Domains gar nicht erreichbar.

## ENV-Variablen

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `DATABASE_URL` | ja | Neon-Connection-String (setzt Vercel beim Verbinden) |
| `BLOB_READ_WRITE_TOKEN` oder `BLOB_STORE_ID` | ja | Vercel Blob (setzt Vercel beim Verbinden). Der Store muss **Public** sein. |
| `ADMIN_USER`, `ADMIN_PASSWORD` | ja | Haupt-Admin-Login für `/admin` |
| `AUTH_SECRET` | nein | Schlüssel für Login-Cookies. Leer = abgeleitet aus `VISITOR_SALT`. Ändern meldet alle ab. |
| `VERCEL_TOKEN` | empfohlen | Vercel-Token, damit Kunden Domains selbst anmelden können. Nur für das Team dieses Projekts erstellen. |
| `VERCEL_PROJECT_ID` | mit Token | Vercel → Projekt → *Settings → General → Project ID* |
| `VERCEL_TEAM_ID` | wenn Team | Vercel → Team → *Settings → General → Team ID* |
| `VISITOR_SALT` | ja | Geheimer Schlüssel für die anonyme Besucher-ID. Lang und zufällig (`openssl rand -hex 32`). **Nie ändern**, sonst zählen alle Besucher ab dann als neu. |
| `PROXYCHECK_API_KEY` | empfohlen | Key von proxycheck.io. Leer = keine VPN-Prüfung. |
| `PROXYCHECK_DISABLED` | nein | `1` = Kill-Switch, proxycheck.io wird gar nicht mehr gefragt |
| `PROXYCHECK_TIMEOUT_MS` | nein | Standard `800` |
| `ADMIN_HOST` | nein | `/admin` nur auf dieser Domain erlauben |
| `STATS_API_KEY` | nein | Interner Schlüssel für `/api/stats` und `/api/stats/pages`, sieht alle Kunden (leer = aus). Kunden-Schlüssel kommen aus dem Admin. |
| `STATS_TIMEZONE` | nein | Standard `Europe/Berlin`, gilt für Heute/Gestern und Tagesverlauf |

## Wie es funktioniert

### Öffentliche Seite `domain/slug`
Die Middleware schreibt `domain.de/anna` intern auf `/site/domain.de/anna` um. Reihenfolge der Prüfungen (gleich für die Seite und für `/r/<id>`):
1. **Bot / Link-Vorschau** (facebookexternalhit, WhatsApp, Telegram, Googlebot, curl …) → neutrale Seite ohne Links, kein Tracking.
2. **Land geblockt** (Vercel-Header `x-vercel-ip-country`) → „nicht verfügbar“.
3. **VPN/Proxy** (wenn pro Seite aktiviert) → „nicht verfügbar“.
4. Sonst die Seite. Offline-Seiten liefern 404.

### Maskierte Links `/r/<id>`
Buttons zeigen nie auf das Ziel, sondern auf `/r/<zufällige-id>` (10 Zeichen, nicht durchzählbar). Die Ziel-URL steht nur im `Location`-Header der Weiterleitung, nie im HTML.

### 18+-Age-Gate
Pro Button einschaltbar. `/r/<id>` zeigt die Abfrage, „Ich bin 18“ setzt ein Cookie für 30 Tage, loggt `age_confirm` und leitet weiter. Mit Cookie wird direkt weitergeleitet (dann gibt es kein neues `age_confirm`-Event).

### Deeplink aus Instagram/Threads
Erst **beim Klick**, nie beim Laden:
- iOS Instagram: `instagram://extbrowser/?url=…`
- iOS Threads: `barcelona://extbrowser/?url=…`
- Android (Instagram, Threads, Facebook, TikTok): `intent://…#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=…;end`
- Ziel ist immer der eigene `/r/<id>`-Link, damit Masking, Age-Gate und Blocks auch im externen Browser greifen.
- Wenn die Seite nach 1,5 s noch sichtbar ist (User hat „Abbrechen“ getippt), geht es normal im In-App-Browser weiter.
- Der Klick wird **vorher** per `navigator.sendBeacon` geloggt.

Pro Seite (Deeplink-Toggle) und pro Button abschaltbar.

### proxycheck.io
Reihenfolge: In-Memory-LRU (5000 IPs) → Neon-Tabelle `ip_checks` (24 h) → API mit 800 ms Timeout. Bei Timeout oder Fehler wird der Besucher **durchgelassen**, VPN gilt dann als „unbekannt“. Jeder Fehler landet als eine JSON-Zeile im Vercel-Log:

```json
{"evt":"check_failed","svc":"proxycheck","error":"TimeoutError: …","ms":801,"timeoutMs":800}
```

In Vercel → *Logs* nach `"svc":"proxycheck"` filtern. Häufen sich Fehler: `PROXYCHECK_DISABLED=1` setzen und redeployen. IPs werden nur als gesalzener Hash gespeichert. Das kostenlose proxycheck.io-Kontingent sind 1.000 Abfragen/Tag, durch den Cache zählt jede IP nur einmal pro 24 h.

### Bilder
Upload im Editor → sharp: EXIF-Drehung, max. 1600 px Breite, WebP Qualität 85 → Vercel Blob. Vercel nimmt pro Request max. 4,5 MB an, deshalb verkleinert der Browser größere Handyfotos vorher.

### Schriften
Selbst gehostet über `@fontsource` (Inter, Poppins, Montserrat, Playfair Display, Roboto, Lato, Oswald, DM Sans). Es gehen keine Anfragen an Google Fonts (DSGVO).

## Tracking & Stats

Alle Events stehen in einer Tabelle `events`: `pageview`, `click`, `age_confirm` mit Land, Gerät, In-App ja/nein (+ welche App), VPN, `visitor_hash` und Zeit.

- **Besucher-ID** = HMAC-SHA-256(IP + User-Agent, `VISITOR_SALT`). Ein einfacher SHA-256 wäre durch Durchprobieren aller IPv4-Adressen umkehrbar, mit geheimem Salt nicht.
- **Pageview** wird vom Browser einmal pro Seitenaufruf gesendet (React-Doppel-Effekte zählen nicht doppelt). Neuladen und je nach Browser auch der Zurück-Button zählen als neuer Aufruf, deshalb rechnet die CTR mit eindeutigen Besuchern.
- **Klick** wird nur einmal gezählt, im In-App-Browser vor dem Absprung. `/r/<id>` selbst loggt nichts, sonst gäbe es beim Öffnen im externen Browser einen zweiten Klick.
- **CTR** = eindeutige Besucher mit Klick ÷ eindeutige Besucher mit Aufruf (nicht Klicks ÷ Aufrufe).
- Bots werden nie geloggt.

**Übersicht** (`/admin/stats`): alle Seiten gruppiert nach Model, Filter Heute/Gestern/7 Tage/30 Tage/Custom. Die Model-Zeile zählt Besucher, die mehrere Seiten eines Models besucht haben, nur einmal.

**Detail** (`/admin/stats/<id>`): Funnel Aufrufe → OF-Klicks → 18+ bestätigt, Länder, Geräte, In-App-Anteil, VPN, Verlauf pro Tag, Klicks pro Button.

Bekannte Unschärfe: Wechselt ein Besucher per Deeplink von Instagram in Safari, ändert sich der User-Agent und damit die Besucher-ID. Klick (Instagram) und 18+ (Safari) zählen dann als zwei Besucher. Pro Funnel-Stufe stimmt die Zahl trotzdem.

### Stats-API

```bash
curl -H "x-api-key: $STATS_API_KEY" "https://admin.meinlink.de/api/stats?range=7d"
curl -H "x-api-key: $STATS_API_KEY" "https://admin.meinlink.de/api/stats?range=custom&from=2026-09-01&to=2026-09-30&page=3"
```

`range` = `today | yesterday | 7d | 30d | custom` (mit `from`/`to`). Ohne `page`: Summen, Models, alle Seiten. Mit `page`: Detail wie im Admin.

**CRM-Anbindung:** Jede Seite hat im Editor das Feld **CRM-ID** (ID des Creators im CRM). Die API liefert alle Kunden:
- ohne Parameter zusätzlich `tenants` (id, name) und `creators` (pro CRM-ID: Summen über alle Seiten, `page_ids`, `models`, `tenant_ids`; ein Besucher zählt pro Creator einmal),
- mit `crm_id=<id>`: `creator` (Summen, `null` wenn unbekannt) und `daily` (Tagesverlauf).

```bash
curl -H "x-api-key: $STATS_API_KEY" "https://links-eight-wheat.vercel.app/api/stats?range=30d&crm_id=123"
```

**Tagesverlauf pro Seite:** `GET /api/stats/pages?range=…` (gleicher Header, gleiche `range`-Werte). Liefert alle Seiten aller Kunden, auch ohne Traffic oder CRM-ID: `page_id`, `domain`, `slug`, `crm_id` (oder `null`), `title`, `destination_url` (Ziel des ersten Buttons, `null` ohne Buttons) und `daily` mit einem Eintrag pro **UTC**-Kalendertag (mit Nullen aufgefüllt; Felder `views`, `u_views`, `clicks`, `u_clicks`, `confirms`, `u_confirms`). `u_*` zählt eindeutige Besucher pro Tag. Achtung: `/api/stats` rechnet Tage in `STATS_TIMEZONE`, dieser Endpunkt in UTC. Dazu je Seite `path` (= `slug`), `url` (`https://<domain>/<path>`) und `note` (Notiz aus dem Editor).

**Lesezugang für Kunden** (*API-Schlüssel*, nur Haupt-Admin): Ein Schlüssel gehört fest zu einem Kunden. Mit ihm liefert `GET /api/stats/pages` nur die Seiten dieses Kunden (auch ohne Traffic), ohne `crm_id`, `daily` nur mit Tagen, an denen es Daten gibt, und je Tag `targets` (Klicks pro Button: `target_id`, `label`, `url`, `clicks`, `u_clicks`; Label und URL sind der heutige Stand des Buttons, bei gelöschten Buttons `null`). Höchstens 92 Tage je Abruf (sonst 400). Zeitraum streng: `range=today|yesterday|7d|30d` oder `from=YYYY-MM-DD&to=YYYY-MM-DD` (mit oder ohne `range=custom`, auch als ein kodierter Wert `range=custom%26from%3D…`); alles andere gibt 400 statt still 7 Tage. `page_id` bleibt beim Umbenennen (Slug/Domain) gleich, `target_id` solange der Button nicht gelöscht wird; Kopieren erzeugt eine neue Seite mit neuer `page_id`. `/api/stats` antwortet für Kunden-Schlüssel mit 403. Den Kunden bestimmt nur der Schlüssel, Parameter in der Anfrage ändern daran nichts. Gespeichert wird nur der SHA-256-Hash, der Klartext erscheint einmal beim Anlegen. Sperren wirkt sofort (401). Abnahme gegen die echte Instanz: `LINKHUB_URL=… STATS_API_KEY=… TENANT_KEY=… node scripts/check-stats-api.mjs`.

Der Schlüssel gehört nur auf den CRM-Server, nie in den Browser.

## Lokale Entwicklung

```bash
npm install
cp .env.example .env.local
# Option A: Neon-DB (auch ein Neon-Branch) als DATABASE_URL
# Option B: lokales Postgres, dann zusätzlich DATABASE_DRIVER=pg
npm run db:migrate
npm run dev
```

Ohne `BLOB_READ_WRITE_TOKEN` landen Uploads lokal in `.uploads/` (nur außerhalb von Vercel). Lokal gibt es keinen `x-vercel-ip-country`-Header, Land ist dann „unbekannt“ (außer proxycheck.io liefert es).

Schema ändern: `src/db/schema.ts` anpassen → `npm run db:generate` → neue SQL-Datei in `drizzle/` committen → `npm run db:migrate`.

## Arbeitsweise

- Jedes Feature ein eigener Commit, vor dem Push nachfragen.
- Vor größeren Änderungen einen Tag setzen: `git tag vor-stats-umbau && git push --tags`. Zurück: `git revert` bis zum Tag oder in Vercel das alte Deployment wieder *Promote to Production*.
- Tracking-Änderungen gegen echte Daten prüfen, z. B.:
  ```sql
  -- doppelte Events desselben Besuchers in derselben Sekunde
  select page_id, type, visitor_hash, count(*)
  from events where created_at > now() - interval '1 day'
  group by page_id, type, visitor_hash, date_trunc('second', created_at)
  having count(*) > 1;
  ```

## Später

- **CRM-Anmeldung:** Login über das CRM (signierter Kurzzeit-Link), damit Mitarbeiter keinen zweiten Login brauchen.
- Rate-Limit auf `/api/e`, falls jemand gezielt Fake-Events schickt.
