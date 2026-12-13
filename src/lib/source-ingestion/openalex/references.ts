import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { itemSourceLink, sourceConnection, sourceRecordAlias } from "@/db/schema/source";
import { OPENALEX_WORK_PROVIDERS } from "@/lib/source-providers";
import { matchesItemKeys } from "@/db/record-queries";
import { sourceReference } from "@/db/schema/topics";
import { replaceSourcePairs } from "@/lib/links/source-pairs";
import { replaceSourceLinks } from "@/lib/links/item-links";
import type { SourceItemUpsert } from "../batch-schema";

/** Every source's key, for a lookup whose index starts with the source. */
const everySource = (tx: Pick<Database, "select">) => tx.select({key: sourceConnection.key}).from(sourceConnection);

/** The record each OpenAlex work is in here: the one imported from it, or the one kept when it was withdrawn as a repeat. */
export async function openAlexItemKeys(tx: Pick<Database, "select">, recordKeys: string[]) {
  const identities = new Map<string, string>();
  for (let offset = 0; offset < recordKeys.length; offset += 1000) {
    await resolveWorkBatch(tx, recordKeys.slice(offset, offset + 1000), identities);
  }
  return identities;
}

async function resolveWorkBatch(tx: Pick<Database, "select">, keys: string[], identities: Map<string, string>) {
  const found = await tx.select({record: itemSourceLink.sourceRecordKey, key: itemSourceLink.itemKey, withdrawn: itemSourceLink.remoteDeleted}).from(itemSourceLink)
    .innerJoin(sourceConnection, eq(sourceConnection.key, itemSourceLink.sourceConnectionKey))
    .where(and(inArray(sourceConnection.provider, OPENALEX_WORK_PROVIDERS), matchesItemKeys(itemSourceLink.sourceRecordKey, keys)))
    // A live record before a withdrawn one, then the first by key: the same work always names the same record.
    .orderBy(asc(itemSourceLink.remoteDeleted), asc(itemSourceLink.itemKey));
  const unresolved = new Set(keys);
  for (const target of found) {
    if (!identities.has(target.record)) identities.set(target.record, target.key);
    if (!target.withdrawn) unresolved.delete(target.record);
  }
  // Keep a withdrawn work as a fallback. Only a live record kept instead of it can replace it.
  if (!unresolved.size) return;
  const repeats = await tx.select({record: sourceRecordAlias.aliasKey, key: sourceRecordAlias.itemKey}).from(sourceRecordAlias)
    .innerJoin(itemSourceLink, and(eq(itemSourceLink.itemKey, sourceRecordAlias.itemKey), eq(itemSourceLink.sourceConnectionKey, sourceRecordAlias.sourceConnectionKey)))
    // The literal also lets a prepared plan use sourceRecordAlias_repeat_idx.
    .where(and(sql`${sourceRecordAlias.kind} = 'duplicate-of'`, eq(itemSourceLink.remoteDeleted, false), matchesItemKeys(sourceRecordAlias.aliasKey, [...unresolved])))
    .orderBy(asc(sourceRecordAlias.itemKey));
  for (const target of repeats) {
    if (unresolved.delete(target.record)) identities.set(target.record, target.key);
  }
}

async function resolveCites(tx: DatabaseTransaction, sourceConnectionKey: string, fromKeys: string[]) {
  const references = await tx.select().from(sourceReference).where(and(eq(sourceReference.sourceConnectionKey, sourceConnectionKey), matchesItemKeys(sourceReference.itemKey, fromKeys)));
  const identities = await openAlexItemKeys(tx, [...new Set(references.map(row => row.targetRecordKey))]);
  const result = await replaceSourceLinks(tx, {sourceConnectionKey, kind: "cites", fromKeys,
    links: references.flatMap(reference => {
      const toKey = identities.get(reference.targetRecordKey);
      return toKey && toKey !== reference.itemKey ? [{fromKey: reference.itemKey, toKey}] : [];
    }),
  });
  return result.changedItemKeys;
}

/** A newly imported target resolves references saved by any overlapping query. */
export async function updateOpenAlexReferences(tx: DatabaseTransaction, sourceKey: string, records: SourceItemUpsert[], keys: Map<string, string>) {
  const roots = records.filter(record => !record.parentSourceRecordKey);
  if (!roots.length) return [];
  const changedKeys = roots.map(record => keys.get(record.sourceRecordKey)!);
  await replaceSourcePairs(tx, { sourceConnectionKey: sourceKey }, changedKeys,
    roots.flatMap(record => record.referencedSourceRecordKeys.map(toKey => ({ fromKey: keys.get(record.sourceRecordKey)!, toKey }))),
  );
  // The works that cite these, and these works' own references in any source: two reads, each through an index. Asked
  // for as one "either", neither index answers it and every reference in the library is read for each page.
  const pairs = {sourceKey: sourceReference.sourceConnectionKey, itemKey: sourceReference.itemKey};
  const affected = [
    ...await tx.selectDistinct(pairs).from(sourceReference).where(matchesItemKeys(sourceReference.targetRecordKey, roots.map(record => record.sourceRecordKey))),
    ...await tx.selectDistinct(pairs).from(sourceReference).where(and(inArray(sourceReference.sourceConnectionKey, everySource(tx)), matchesItemKeys(sourceReference.itemKey, changedKeys))),
  ];
  const groups = new Map<string, Set<string>>([[sourceKey, new Set(changedKeys)]]);
  for (const row of affected) {
    const group = groups.get(row.sourceKey) ?? new Set<string>();
    group.add(row.itemKey);
    groups.set(row.sourceKey, group);
  }
  const changes = new Set<string>();
  for (const [sourceConnectionKey, fromKeys] of groups) {
    // Resolve bounded groups so a heavily cited work cannot make one huge SQL parameter list.
    const from = [...fromKeys];
    for (let offset = 0; offset < from.length; offset += 100) {
      for (const key of await resolveCites(tx, sourceConnectionKey, from.slice(offset, offset + 100))) changes.add(key);
    }
  }
  return [...changes];
}
