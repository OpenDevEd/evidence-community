import "server-only";
import { and, asc, count, desc, sql, type SQL } from "drizzle-orm";
import { getDatabaseForConfig } from "@/db";
import { item } from "@/db/schema/tables/item";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { publicParentVisibility } from "@/lib/public-item-visibility";
import { readPublicItems } from "@/lib/search-index/projection";
import { toLightweightItem } from "@/lib/search";
import { publicTagRules } from "@/lib/tags";
import { readAuthorProfiles } from "@/lib/authors/catalog-server";
import { linkedId } from "@/lib/authors/profiles";

/** Records per browse page: enough that a year needs few pages, few enough to read. */
export const BROWSE_PAGE_SIZE = 100;

/** A year as a browse address writes it. */
export const BROWSE_YEAR = /^[12]\d{3}$/;

/** The page in `?page=`; anything unreadable is the first. */
export const browsePageOf = (raw: string | undefined) => Math.max(1, Number.parseInt(raw ?? "1", 10) || 1);

/** The periods either side of one in a newest-first list, older first; none for a period outside the list. */
export function neighboursOf(order: number[], current: number | null | "unknown", step: (value: number) => { label: string; href: string }) {
  const at = typeof current === "number" ? order.indexOf(current) : -1;
  const pick = (index: number) => (at >= 0 && index >= 0 && index < order.length ? step(order[index]!) : null);
  return { older: pick(at + 1), newer: pick(at - 1) };
}

/** Larger years list their months so each record stays a few links from the home page. */
const MONTH_SPLIT = 500;

/** "2021", "2021-05-13" and "May 2021" all give a year. Only a leading YYYY-MM gives a month. */
const yearOf = sql<string | null>`substring(${item.date} from '(?:^|[^0-9])([12][0-9]{3})(?:[^0-9]|$)')`;
const monthOf = sql<number | null>`substring(${item.date} from '^[12][0-9]{3}-([01][0-9])')::int`;

// An invalid month belongs with missing months but keeps its place in the sort order.
const browseMonth = (raw: SQL | SQL.Aliased) => sql<number | null>`case when ${raw} between 1 and 12 then ${raw} end`;

// Reject dates without these four digits before extracting the first complete year.
function inYear(year: number | null) {
  if (year === null) return sql`${yearOf} is null`;
  return and(sql`${item.date} like ${"%" + year + "%"}`, sql`${yearOf} = ${String(year)}`);
}

async function visibleRecords(config: LibraryServerConfig, year?: number | null) {
  const database = await getDatabaseForConfig(config);
  const visible = publicParentVisibility(database, config.content.tags.hidden);
  return { database, where: year === undefined ? visible : and(visible, inYear(year)) };
}

/** Count identical dates first. Parse each distinct date once for the list of years
 * and, on a year page, the months that might need their own pages. */
async function calendar(config: LibraryServerConfig, selected?: number) {
  const { database, where } = await visibleRecords(config);
  const selectedMonth = selected === undefined ? sql<null>`null::int`
    : sql<number | null>`case when ${inYear(selected)} then ${browseMonth(monthOf)} end`;
  const dates = database.select({
    year: yearOf.as("year"), month: selectedMonth.as("month"), records: count().as("records"),
  }).from(item).where(where).groupBy(item.date).as("dates");
  const rows = await database.select({
    year: dates.year, month: dates.month, records: sql`sum(${dates.records})`.mapWith(Number),
  }).from(dates).groupBy(dates.year, dates.month)
    .orderBy(sql`${dates.year} desc nulls last`, sql`${dates.month} desc nulls last`);
  const totals = new Map<number | null, number>();
  const months: { month: number; records: number }[] = [];
  let unknown = 0;
  for (const row of rows) {
    const key = row.year === null ? null : Number(row.year);
    totals.set(key, (totals.get(key) ?? 0) + row.records);
    if (key !== selected) continue;
    if (row.month === null) unknown = row.records;
    else months.push({ month: row.month, records: row.records });
  }
  return { totals, months, unknown };
}

/** Newest years first, with a separate count for records that give no year. */
export async function readBrowseYears(config: LibraryServerConfig) {
  const { totals } = await calendar(config);
  return {
    years: Array.from(totals).flatMap(([year, records]) => year === null ? [] : [{ year, records }]),
    undated: totals.get(null) ?? 0,
  };
}

/** The undated list has no neighbours or month links. Its page already counts its records. */
export async function readBrowseYear(config: LibraryServerConfig, year: number | null) {
  if (year === null) return { older: null, newer: null, split: null };
  const { totals, months, unknown } = await calendar(config, year);
  const total = totals.get(year);
  if (!total) return null;
  const order = Array.from(totals.keys()).filter((each) => each !== null);
  const steps = neighboursOf(order, year, (each) => ({ label: String(each), href: `/browse/${each}` }));
  return { ...steps, split: total > MONTH_SPLIT ? { year, total, months, unknown } : null };
}

/** A page of a year (null for undated) or of one of its months. The matching keys,
 * the page count and the links to adjacent months all use one scan of the library. */
export async function readBrowsePage(config: LibraryServerConfig, year: number | null, page: number, month?: number | "unknown") {
  const { database, where } = await visibleRecords(config, year);
  const records = database.$with("records").as(database.select({
    key: item.key, date: item.date, rawMonth: monthOf.as("raw_month"),
  }).from(item).where(where));
  const group = month === undefined ? sql<null>`null::int` : browseMonth(records.rawMonth);
  const selected = month === undefined ? sql`true` : month === "unknown" ? sql`${group} is null` : sql`${group} = ${month}`;
  // Even a page number too large for a PostgreSQL offset should reach the usual 404.
  const offset = Math.min((page - 1) * BROWSE_PAGE_SIZE, Number.MAX_SAFE_INTEGER);
  const pageKeys = database.select({ key: records.key }).from(records).where(selected)
    .orderBy(sql`${records.rawMonth} desc nulls last`, desc(records.date), asc(records.key))
    .limit(BROWSE_PAGE_SIZE).offset(offset);
  const rows = await database.with(records).select({
    month: group, total: count(), keys: sql<string[] | null>`case when ${selected} then array(${pageKeys}) end`,
  }).from(records).groupBy(group).orderBy(sql`${group} desc nulls last`);
  const months = rows.flatMap((row) => row.month === null ? [] : [row.month]);
  const current = rows.find((row) => row.keys !== null);
  const keys = current?.keys ?? [];
  const total = current?.total ?? 0;

  // Each card keeps what a result card keeps of its files, so it shows its PDF's first page.
  const rules = publicTagRules(config);
  const cards = (await readPublicItems(database, keys, config)).map(card => toLightweightItem(card, rules));
  const profiles = await readAuthorProfiles(cards.flatMap((card) => card.creators ?? []).flatMap((creator) => linkedId(creator) ?? []));
  return { cards, profiles, months, total, pages: Math.max(1, Math.ceil(total / BROWSE_PAGE_SIZE)) };
}
