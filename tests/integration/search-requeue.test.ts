import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { outbox, sourceConnection, sourceSyncRun } from "@opendeved/evidence-library-core";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { enqueueItemSearchReprojections } from "@/lib/publication/queue";
import { processNextSearchOutboxBatch, searchOutboxPlan } from "@/lib/search-index/consumer";
import type { SearchWriteOptions } from "@/lib/search-index/writer";
import { minimalLibraryConfig } from "../fixtures/library-config";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";

const config = libraryConfigSchema.parse(minimalLibraryConfig);
const first = { itemKey: "AAAAAAAA", revision: 1 };
const other = { itemKey: "BBBBBBBB", revision: 1 };

it("keeps a new projection behind the writer, then runs just the change even after two requeues", async () => {
	await withIsolatedPublicationDatabase(async (database) => {
		const queue = (...items: typeof first[]) => database.transaction(tx => enqueueItemSearchReprojections(tx, items, new Date()));
		await queue(other, first);
		const batches: number[][] = [];
		let concurrent: unknown;
		const writer = {
			batch({ eventIds }: SearchWriteOptions) {
				batches.push(eventIds ?? []);
				return {
					async add() {},
					async finish() {
						if (batches.length !== 1) return;
						await queue(first);
						concurrent = await processNextSearchOutboxBatch({ database, config, writer, workerId: "other" });
					},
				};
			},
		};
		// Replace the event before the first write, and again before acknowledgment.
		const run = () => processNextSearchOutboxBatch({
			database, config, writer, workerId: "first",
			async onProgress() {
				if (batches.length === 0) await queue(first);
			},
		});
		await run();
		expect(concurrent).toBeNull();
		const [again, done] = await database.select().from(outbox).orderBy(outbox.entityKey);
		expect(again).toMatchObject({ processedAt: null, attempts: 0, lastError: null, leaseOwner: null, leaseExpiresAt: null });
		expect(batches[0]).toHaveLength(2);
		expect(batches[0]).not.toContain(again!.id);
		expect(done).toMatchObject({ processedAt: expect.any(Date), attempts: 0, lastError: null, leaseOwner: null });
		await run();
		expect(batches[1]).toEqual([again!.id]);
		expect(await run()).toBeNull();
	});
});

it("charges only the versions that failed, with each event's own delay and retry limit", async () => {
	await withIsolatedPublicationDatabase(async (database) => {
		const failedAt = new Date();
		await database.insert(outbox).values([0, 1, 2, 2].map((attempts, i) => ({
			entityType: "item" as const, entityKey: String(i + 1).repeat(8), operation: "upsert" as const, revision: 1, attempts, nextAttemptAt: failedAt,
		})));
		const failure = new Error("unavailable");
		const writer = {
			batch: () => ({
				async add() {},
				async finish() {
					await database.transaction(tx => enqueueItemSearchReprojections(tx, [{ itemKey: "44444444", revision: 1 }], failedAt));
					throw failure;
				},
			}),
		};
		await expect(processNextSearchOutboxBatch({
			database, config, writer, workerId: "worker", maxAttempts: 3, retryBaseMs: 500, retryMaxMs: 1_500, now: () => failedAt,
		})).rejects.toBe(failure);
		const rows = await database.select().from(outbox).orderBy(outbox.entityKey);
		expect(rows.map(row => [row.attempts, row.nextAttemptAt.getTime() - failedAt.getTime(), row.deadLetteredAt, !!row.lastError])).toEqual([
			[1, 500, null, true],
			[2, 1_000, null, true],
			[3, 1_500, failedAt, true],
			[0, 0, null, false],
		]);
		expect(rows.every(row => row.leaseOwner === null && row.leaseExpiresAt === null && row.processedAt === null)).toBe(true);
	});
});

it("resumes indexing when a finished record is requeued in an idle library", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await db.insert(outbox).values([
			{ entityType: "item", entityKey: "FINISHED", operation: "upsert", revision: 1, processedAt: new Date() },
			{ entityType: "item", entityKey: "REJECTED", operation: "upsert", revision: 1, deadLetteredAt: new Date() },
		]);
		expect(await searchOutboxPlan(db)).toBe("empty");
		await db.transaction((transaction) =>
			enqueueItemSearchReprojections(transaction, [{ itemKey: "FINISHED", revision: 1 }], new Date()),
		);
		expect(await searchOutboxPlan(db)).toBe("drain");
	});
});

it("keeps a waiting run's search event at its first queue time, and restarts a finished one", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await db.insert(sourceConnection).values({ key: "oa-requeue", provider: "openalex", scopeKind: "query", config: {} });
		const [run] = await db.insert(sourceSyncRun).values({ sourceConnectionKey: "oa-requeue", workerId: "test" }).returning({ id: sourceSyncRun.id });
		const queuedAt = new Date("2026-09-30T10:00:00Z");
		await db.insert(outbox).values([
			{ entityType: "item", entityKey: "WAITING1", operation: "upsert", revision: 1, sourceSyncRunId: run!.id, createdAt: queuedAt },
			{ entityType: "item", entityKey: "FINISHED", operation: "upsert", revision: 1, sourceSyncRunId: run!.id, createdAt: queuedAt, processedAt: queuedAt },
		]);

		// A PDF stage re-queues both without a run of its own.
		const later = new Date("2026-09-30T11:00:00Z");
		await db.transaction((transaction) =>
			enqueueItemSearchReprojections(transaction, [{ itemKey: "WAITING1", revision: 1 }, { itemKey: "FINISHED", revision: 1 }], later),
		);

		const rows = await db.select().from(outbox);
		const byKey = Object.fromEntries(rows.map((row) => [row.entityKey, row]));
		expect(byKey.WAITING1).toMatchObject({ createdAt: queuedAt, sourceSyncRunId: run!.id, processedAt: null });
		expect(byKey.FINISHED).toMatchObject({ createdAt: later, sourceSyncRunId: run!.id, processedAt: null });
	});
});
