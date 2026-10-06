import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";

export type RangeKey = "today" | "yesterday" | "7d" | "30d" | "custom";
export type Range = { key: RangeKey; from?: string; to?: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRange(sp: { range?: string; from?: string; to?: string }): Range {
  const key = (["today", "yesterday", "7d", "30d", "custom"] as const).find((k) => k === sp.range) ?? "7d";
  if (key === "custom") {
    if (sp.from && DATE_RE.test(sp.from) && sp.to && DATE_RE.test(sp.to)) {
      return sp.from <= sp.to ? { key, from: sp.from, to: sp.to } : { key, from: sp.to, to: sp.from };
    }
    return { key: "7d" };
  }
  return { key };
}

function tz(): string {
  const z = process.env.STATS_TIMEZONE || "Europe/Berlin";
  return /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(z) ? z : "Europe/Berlin";
}

/** Local midnight `daysAgo` days back, as timestamptz. */
function dayStart(daysAgo: number, zone = tz()): SQL {
  return sql`((date_trunc('day', now() at time zone ${zone}) - make_interval(days => ${daysAgo})) at time zone ${zone})`;
}

/** WHERE fragment on e.created_at for the selected range (calendar days in STATS_TIMEZONE). */
export function rangeCond(r: Range, zone = tz()): SQL {
  switch (r.key) {
    case "today":
      return sql`e.created_at >= ${dayStart(0, zone)}`;
    case "yesterday":
      return sql`e.created_at >= ${dayStart(1, zone)} and e.created_at < ${dayStart(0, zone)}`;
    case "7d":
      return sql`e.created_at >= ${dayStart(6, zone)}`;
    case "30d":
      return sql`e.created_at >= ${dayStart(29, zone)}`;
    case "custom":
      return sql`e.created_at >= (${r.from}::date::timestamp at time zone ${zone}) and e.created_at < ((${r.to}::date + 1)::timestamp at time zone ${zone})`;
  }
}

/** First and last calendar day of the range in `zone`, as SQL dates. */
function rangeDays(r: Range, zone: string): { first: SQL; last: SQL } {
  const today = sql`(now() at time zone ${zone})::date`;
  switch (r.key) {
    case "today":
      return { first: today, last: today };
    case "yesterday":
      return { first: sql`(${today} - 1)`, last: sql`(${today} - 1)` };
    case "7d":
      return { first: sql`(${today} - 6)`, last: today };
    case "30d":
      return { first: sql`(${today} - 29)`, last: today };
    case "custom":
      return { first: sql`${r.from}::date`, last: sql`${r.to}::date` };
  }
}

/**
 * u_* are distinct visitors (visitor_hash). CTR uses them, not raw counts,
 * so reloads and back-button returns do not distort it.
 */
const METRICS = sql`
  count(*) filter (where e.type = 'pageview')::int as views,
  count(distinct e.visitor_hash) filter (where e.type = 'pageview')::int as u_views,
  count(*) filter (where e.type = 'click')::int as clicks,
  count(distinct e.visitor_hash) filter (where e.type = 'click')::int as u_clicks,
  count(*) filter (where e.type = 'age_confirm')::int as confirms,
  count(distinct e.visitor_hash) filter (where e.type = 'age_confirm')::int as u_confirms`;

export type Metrics = {
  views: number;
  u_views: number;
  clicks: number;
  u_clicks: number;
  confirms: number;
  u_confirms: number;
};

export function ctr(m: Pick<Metrics, "u_views" | "u_clicks">): number | null {
  return m.u_views > 0 ? m.u_clicks / m.u_views : null;
}

async function rows<T>(q: SQL): Promise<T[]> {
  const res = (await db().execute(q)) as unknown as { rows: T[] };
  return res.rows;
}

export type PageRow = Metrics & {
  id: number;
  tenant_id: number;
  domain: string;
  slug: string;
  model: string;
  crm_id: string;
  notes: string;
  live: boolean;
};

/** Key of a model group: the same model name in two tenants is two groups. */
export function modelKey(tenantId: number, model: string): string {
  return `${tenantId}:${model}`;
}

/** tenantId null = all tenants (superadmin / stats API). */
export async function overview(r: Range, tenantId: number | null = null) {
  const cond = rangeCond(r);
  const scope = tenantId == null ? sql`true` : sql`p.tenant_id = ${tenantId}`;
  const [perPage, perModel, total] = await Promise.all([
    rows<PageRow>(sql`
      select p.id, p.tenant_id, p.domain, p.slug, p.model, p.crm_id, p.notes, p.live, ${METRICS}
      from pages p left join events e on e.page_id = p.id and ${cond}
      where ${scope}
      group by p.id
      order by p.tenant_id, lower(p.model), p.domain, p.slug`),
    // Separate query: a visitor seen on two pages of one model counts once for the model.
    rows<Metrics & { tenant_id: number; model: string }>(sql`
      select p.tenant_id, p.model, ${METRICS}
      from pages p left join events e on e.page_id = p.id and ${cond}
      where ${scope}
      group by p.tenant_id, p.model`),
    // Events of deleted pages only show up in the all-tenants total.
    tenantId == null
      ? rows<Metrics>(sql`select ${METRICS} from events e where ${cond}`)
      : rows<Metrics>(sql`select ${METRICS} from events e join pages p on p.id = e.page_id where ${scope} and ${cond}`),
  ]);
  return { perPage, perModel: new Map(perModel.map((m) => [modelKey(m.tenant_id, m.model), m])), total: total[0]! };
}

export type Breakdown = { key: string | null; u_views: number; u_clicks: number; u_confirms: number; views: number; clicks: number };

async function breakdown(pageId: number, cond: SQL, dim: SQL): Promise<Breakdown[]> {
  return rows<Breakdown>(sql`
    select ${dim} as key,
      count(*) filter (where e.type = 'pageview')::int as views,
      count(*) filter (where e.type = 'click')::int as clicks,
      count(distinct e.visitor_hash) filter (where e.type = 'pageview')::int as u_views,
      count(distinct e.visitor_hash) filter (where e.type = 'click')::int as u_clicks,
      count(distinct e.visitor_hash) filter (where e.type = 'age_confirm')::int as u_confirms
    from events e
    where e.page_id = ${pageId} and ${cond}
    group by 1
    order by u_views desc, u_clicks desc`);
}

export async function pageDetail(pageId: number, r: Range) {
  const cond = rangeCond(r);
  const [totals, countries, devices, inApp, vpn, daily, perButton] = await Promise.all([
    rows<Metrics>(sql`select ${METRICS} from events e where e.page_id = ${pageId} and ${cond}`),
    breakdown(pageId, cond, sql`coalesce(e.country, '??')`),
    breakdown(pageId, cond, sql`e.device`),
    breakdown(pageId, cond, sql`coalesce(e.in_app_name, 'browser')`),
    breakdown(pageId, cond, sql`case when e.is_vpn is null then 'unbekannt' when e.is_vpn then 'VPN/Proxy' else 'kein VPN' end`),
    rows<Metrics & { day: string }>(sql`
      select to_char(date_trunc('day', e.created_at at time zone ${tz()}), 'YYYY-MM-DD') as day, ${METRICS}
      from events e where e.page_id = ${pageId} and ${cond}
      group by 1 order by 1`),
    rows<{ button_id: string; label: string | null; clicks: number; u_clicks: number; u_confirms: number }>(sql`
      select e.button_id, b.label,
        count(*) filter (where e.type = 'click')::int as clicks,
        count(distinct e.visitor_hash) filter (where e.type = 'click')::int as u_clicks,
        count(distinct e.visitor_hash) filter (where e.type = 'age_confirm')::int as u_confirms
      from events e left join buttons b on b.id = e.button_id
      where e.page_id = ${pageId} and e.button_id is not null and ${cond}
      group by e.button_id, b.label
      order by u_clicks desc`),
  ]);
  return { totals: totals[0]!, countries, devices, inApp, vpn, daily, perButton };
}

export type CreatorRow = Metrics & { crm_id: string; tenant_ids: number[]; models: string[]; page_ids: number[] };

/**
 * Stats per CRM creator (pages.crm_id), across all tenants. A visitor seen on two pages
 * of one creator counts once. `crmId` limits it to one creator and adds the daily series.
 */
export async function creatorStats(r: Range, crmId?: string) {
  const cond = rangeCond(r);
  const only = crmId ? sql`p.crm_id = ${crmId}` : sql`p.crm_id <> ''`;
  const [creators, daily] = await Promise.all([
    rows<CreatorRow>(sql`
      select p.crm_id,
        array_agg(distinct p.tenant_id) as tenant_ids,
        array_agg(distinct p.model) as models,
        array_agg(distinct p.id) as page_ids,
        ${METRICS}
      from pages p left join events e on e.page_id = p.id and ${cond}
      where ${only}
      group by p.crm_id
      order by p.crm_id`),
    crmId
      ? rows<Metrics & { day: string }>(sql`
          select to_char(date_trunc('day', e.created_at at time zone ${tz()}), 'YYYY-MM-DD') as day, ${METRICS}
          from events e join pages p on p.id = e.page_id
          where ${only} and ${cond}
          group by 1 order by 1`)
      : Promise.resolve(null),
  ]);
  return { creators, daily };
}

export type PageDailyRow = {
  page_id: number;
  domain: string;
  slug: string;
  crm_id: string | null;
  title: string;
  destination_url: string | null;
  daily: ({ day: string } & Metrics)[];
};

/**
 * Every page (traffic or not) with one row per UTC calendar day of the range, zero-filled.
 * destination_url = target of the page's first button (null without buttons).
 */
export async function pagesDaily(r: Range): Promise<PageDailyRow[]> {
  const zone = "UTC";
  const cond = rangeCond(r, zone);
  const { first, last } = rangeDays(r, zone);
  return rows<PageDailyRow>(sql`
    with agg as (
      select e.page_id, (e.created_at at time zone 'UTC')::date as day, ${METRICS}
      from events e
      where ${cond}
      group by 1, 2
    ),
    days as (
      select d::date as day from generate_series(${first}, ${last}, interval '1 day') d
    )
    select p.id as page_id, p.domain, p.slug,
      nullif(p.crm_id, '') as crm_id,
      coalesce(p.config->>'title', '') as title,
      (select b.url from buttons b where b.page_id = p.id order by b.position limit 1) as destination_url,
      coalesce((
        select json_agg(json_build_object(
          'day', to_char(days.day, 'YYYY-MM-DD'),
          'views', coalesce(a.views, 0), 'u_views', coalesce(a.u_views, 0),
          'clicks', coalesce(a.clicks, 0), 'u_clicks', coalesce(a.u_clicks, 0),
          'confirms', coalesce(a.confirms, 0), 'u_confirms', coalesce(a.u_confirms, 0)
        ) order by days.day)
        from days left join agg a on a.page_id = p.id and a.day = days.day
      ), '[]'::json) as daily
    from pages p
    order by p.id`);
}
