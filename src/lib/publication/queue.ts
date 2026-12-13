import type { ProviderSyncState, ProviderSyncStatePatch } from "@opendeved/doi-sync-core";
import { chunkValues } from "@/lib/chunk-values";
import { outbox } from "@opendeved/evidence-library-core";
import { setTimeout as delay } from "node:timers/promises";
import {
	and,
	desc,
	eq,
	gt,
	isNotNull,
	isNull,
	lte,
	ne,
	notExists,
	or,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { tryLockItemMutation } from "@/db/canonical-mutation-lock";
import {
	publicationSyncJob,
	publicationTarget,
	type PublicationEnvironment,
	type PublicationJobReason,
	type PublicationProvider,
	type ZenodoIdentifierPolicy,
} from "@/db/schema/publication";
import { itemFilePublication } from "@/db/schema/source";

type Executor = Database | DatabaseTransaction;

export function publicationJobState(
	job: typeof publicationSyncJob.$inferSelect,
) {
	if (job.processedAt) return "finished" as const;
	if (job.deadLetteredAt) return "failed" as const;
	if (job.leaseOwner) return "working" as const;
	if (job.attempts > 0) return "retrying" as const;
	return "queued" as const;
}

export class PublicationJobLeaseLostError extends Error {
	constructor() {
		super("The publication job lease was lost");
		this.name = "PublicationJobLeaseLostError";
	}
}

export async function renewPublicationJobLease(
	database: Executor,
	input: {
		jobId: number;
		workerId: string;
		heartbeatAt: Date;
		leaseSeconds: number;
	},
) {
	const [job] = await database
		.update(publicationSyncJob)
		.set({
			leaseExpiresAt: new Date(
				input.heartbeatAt.getTime() + input.leaseSeconds * 1_000,
			),
			updatedAt: input.heartbeatAt,
		})
		.where(
			and(
				eq(publicationSyncJob.id, input.jobId),
				eq(publicationSyncJob.leaseOwner, input.workerId),
				gt(publicationSyncJob.leaseExpiresAt, input.heartbeatAt),
				isNull(publicationSyncJob.processedAt),
				isNull(publicationSyncJob.deadLetteredAt),
				isNull(publicationSyncJob.supersededAt),
			),
		)
		.returning({ id: publicationSyncJob.id });
	if (!job) throw new PublicationJobLeaseLostError();
}

async function withPublicationJobHeartbeat<T>(
	database: Executor,
	input: {
		jobId: number;
		workerId: string;
		leaseSeconds: number;
		heartbeatIntervalMs?: number;
		now: () => Date;
		signal?: AbortSignal;
	},
	operation: (signal: AbortSignal) => Promise<T>,
) {
	const leaseMs = input.leaseSeconds * 1_000;
	const heartbeatIntervalMs =
		input.heartbeatIntervalMs ?? Math.min(30_000, Math.floor(leaseMs / 3));
	if (
		!Number.isSafeInteger(heartbeatIntervalMs) ||
		heartbeatIntervalMs < 100 ||
		heartbeatIntervalMs >= leaseMs
	) {
		throw new Error(
			"heartbeatIntervalMs must be an integer of at least 100 and less than the job lease",
		);
	}
	const heartbeatAbort = new AbortController();
	const signal = input.signal
		? AbortSignal.any([input.signal, heartbeatAbort.signal])
		: heartbeatAbort.signal;
	signal.throwIfAborted();
	let heartbeatFailure: unknown = null;
	const heartbeat = (async () => {
		try {
			while (!signal.aborted) {
				await delay(heartbeatIntervalMs, undefined, { signal });
				await renewPublicationJobLease(database, {
					jobId: input.jobId,
					workerId: input.workerId,
					heartbeatAt: input.now(),
					leaseSeconds: input.leaseSeconds,
				});
			}
		} catch (error) {
			if (signal.aborted) return;
			heartbeatFailure = error;
			heartbeatAbort.abort(error);
		}
	})();
	try {
		const result = await operation(signal);
		if (heartbeatFailure) throw heartbeatFailure;
		return result;
	} catch (error) {
		if (heartbeatFailure) throw heartbeatFailure;
		throw error;
	} finally {
		heartbeatAbort.abort();
		await heartbeat;
	}
}

export async function assertPublicationJobLease(
	transaction: DatabaseTransaction,
	input: { jobId: number; workerId: string; observedAt: Date },
) {
	const [job] = await transaction
		.select({ id: publicationSyncJob.id })
		.from(publicationSyncJob)
		.where(
			and(
				eq(publicationSyncJob.id, input.jobId),
				eq(publicationSyncJob.leaseOwner, input.workerId),
				gt(publicationSyncJob.leaseExpiresAt, input.observedAt),
			),
		)
		.limit(1)
		.for("update");
	if (!job) throw new PublicationJobLeaseLostError();
}

export function publicationJobIdempotencyKey(input: {
	itemKey: string;
	provider: PublicationProvider;
	environment: PublicationEnvironment;
	identifierPolicy: ZenodoIdentifierPolicy | null;
	canonicalRevision: number;
	fileRevision: number | null;
	idempotencyDiscriminator?: string;
}) {
	return [
		"publication",
		input.provider,
		input.environment,
		input.itemKey,
		...(input.identifierPolicy ? [input.identifierPolicy] : []),
		input.canonicalRevision,
		...(input.provider === "zenodo"
			? [input.fileRevision ?? "no-file"]
			: []),
		...(input.idempotencyDiscriminator
			? [input.idempotencyDiscriminator]
			: []),
	].join(":");
}

export async function supersedeUnleasedPublicationJobs(
	transaction: DatabaseTransaction,
	input: {
		itemKey: string;
		provider: PublicationProvider;
		environment: PublicationEnvironment;
		now: Date;
	},
) {
	await transaction
		.update(publicationSyncJob)
		.set({ supersededAt: input.now, updatedAt: input.now })
		.where(
			and(
				eq(publicationSyncJob.itemKey, input.itemKey),
				eq(publicationSyncJob.provider, input.provider),
				eq(publicationSyncJob.environment, input.environment),
				isNull(publicationSyncJob.processedAt),
				isNull(publicationSyncJob.deadLetteredAt),
				isNull(publicationSyncJob.supersededAt),
				isNull(publicationSyncJob.leaseOwner),
			),
		);
}

export async function savePublicationJob(
	transaction: DatabaseTransaction,
	input: {
		itemKey: string;
		provider: PublicationProvider;
		environment: PublicationEnvironment;
		identifierPolicy: ZenodoIdentifierPolicy | null;
		canonicalRevision: number;
		fileRevision: number | null;
		idempotencyDiscriminator?: string;
		reason: PublicationJobReason;
		now: Date;
	},
) {
	const idempotencyKey = publicationJobIdempotencyKey(input);
	const [inserted] = await transaction
		.insert(publicationSyncJob)
		.values({
			itemKey: input.itemKey,
			provider: input.provider,
			environment: input.environment,
			canonicalRevision: input.canonicalRevision,
			fileRevision: input.fileRevision,
			reason: input.reason,
			idempotencyKey,
			nextAttemptAt: input.now,
			createdAt: input.now,
			updatedAt: input.now,
		})
		.onConflictDoNothing({ target: publicationSyncJob.idempotencyKey })
		.returning();
	if (inserted) return inserted;
	const [existing] = await transaction
		.select()
		.from(publicationSyncJob)
		.where(eq(publicationSyncJob.idempotencyKey, idempotencyKey))
		.limit(1);
	if (!existing) throw new Error("The publication job could not be saved");
	if (
		existing.supersededAt &&
		!existing.processedAt &&
		!existing.deadLetteredAt
	) {
		const [restored] = await transaction
			.update(publicationSyncJob)
			.set({
				supersededAt: null,
				nextAttemptAt: input.now,
				reason: input.reason,
				updatedAt: input.now,
			})
			.where(eq(publicationSyncJob.id, existing.id))
			.returning();
		if (!restored)
			throw new Error("The publication job could not be restored");
		return restored;
	}
	return existing;
}

/**
 * Enqueues every active publication target for a parent record. The caller must
 * already hold the record's item advisory lock and call this inside the same
 * transaction as the canonical change.
 */
export async function enqueuePublicationJobsForItem(
	transaction: DatabaseTransaction,
	input: {
		itemKey: string;
		canonicalRevision: number;
		reason: Extract<
			PublicationJobReason,
			| "record_changed"
			| "file_changed"
			| "crossref_verified"
			| "nightly_reconciliation"
			| "provider_audit"
		>;
		now: Date;
		providers?: readonly PublicationProvider[];
		environment?: PublicationEnvironment;
		idempotencyDiscriminator?: string;
	},
) {
	if (input.reason === "provider_audit" && !input.idempotencyDiscriminator) {
		throw new Error("Provider audit jobs require a stable audit id");
	}
	const [targets, publishedFiles] = await Promise.all([
		transaction
			.select()
			.from(publicationTarget)
			.where(
				and(
					eq(publicationTarget.itemKey, input.itemKey),
					isNull(publicationTarget.deactivatedAt),
					isNotNull(publicationTarget.activatedAt),
				),
			),
		transaction
			.select({ revision: itemFilePublication.revision })
			.from(itemFilePublication)
			.where(eq(itemFilePublication.parentItemKey, input.itemKey)),
	]);
	const fileRevision = publishedFiles.length
		? Math.max(...publishedFiles.map(({ revision }) => revision))
		: null;
	const jobs: Array<typeof publicationSyncJob.$inferSelect> = [];
	for (const target of targets) {
		if (!matchesPublicationTarget(target, input)) continue;
		if (input.reason !== "provider_audit") {
			await supersedeUnleasedPublicationJobs(transaction, {
				itemKey: input.itemKey,
				provider: target.provider,
				environment: target.environment,
				now: input.now,
			});
		}
		const job = await savePublicationJob(transaction, {
			itemKey: input.itemKey,
			provider: target.provider,
			environment: target.environment,
			identifierPolicy: target.identifierPolicy,
			canonicalRevision: input.canonicalRevision,
			fileRevision: target.provider === "zenodo" ? fileRevision : null,
			idempotencyDiscriminator: input.idempotencyDiscriminator,
			reason: input.reason,
			now: input.now,
		});
		jobs.push(job);
	}
	return jobs;
}

export function enqueueItemSearchReprojection(
	transaction: DatabaseTransaction,
	input: { itemKey: string; revision: number; queuedAt: Date },
) {
	return enqueueItemSearchReprojections(transaction, [input], input.queuedAt);
}

/**
 * Queue the current revision again. A writer keeps its lease but sees a new id
 * and releases that version for a fresh read. Link imports instead need a new
 * revision for actively leased records. Return those keys without changing them.
 */
export async function enqueueItemSearchReprojections(
	transaction: DatabaseTransaction,
	items: readonly { itemKey: string; revision: number }[],
	queuedAt: Date,
	sourceSyncRunId: number | null = null,
	whenLeased: "requeue" | "new-revision" = "requeue",
) {
	// Take locks in the worker's key order, including across chunks.
	const ordered = items.toSorted((a, b) => a.itemKey < b.itemKey ? -1 : a.itemKey > b.itemKey ? 1 : 0);
	const leased: string[] = [];
	// ON CONFLICT locks even the rows it skips. Only inserts and updates are returned.
	const skipLeased = whenLeased === "new-revision";
	const returning = skipLeased ? sql`
		WHERE o."leaseExpiresAt" IS NULL OR o."leaseExpiresAt" <= excluded."nextAttemptAt"
		RETURNING o."entityKey"` : sql``;
	for (const chunk of chunkValues(ordered, 1_000)) {
		const keys = chunk.map(entry => entry.itemKey);
		const result = await transaction.execute<{ entityKey: string }>(sql`
			INSERT INTO ${outbox} AS o ("entityType", "entityKey", operation, revision, "nextAttemptAt", "sourceSyncRunId")
			SELECT 'item', v.key, 'upsert', v.revision, ${queuedAt.toISOString()}::timestamptz, ${sourceSyncRunId}::bigint
			FROM unnest(${sql.param(keys)}::varchar[], ${sql.param(chunk.map(entry => entry.revision))}::bigint[]) AS v(key, revision)
			ORDER BY v.key
			ON CONFLICT ("entityType", "entityKey", revision) DO UPDATE SET
				-- The id is also the version read by cached record pages.
				id = DEFAULT, attempts = 0, "lastError" = NULL, "nextAttemptAt" = excluded."nextAttemptAt",
				"processedAt" = NULL, "deadLetteredAt" = NULL,
				-- A pending run keeps the stage and time that first queued it.
				"createdAt" = CASE WHEN o."processedAt" IS NULL AND o."sourceSyncRunId" IS NOT NULL
					THEN o."createdAt" ELSE excluded."nextAttemptAt" END,
				"sourceSyncRunId" = CASE WHEN o."processedAt" IS NULL AND o."sourceSyncRunId" IS NOT NULL
					THEN o."sourceSyncRunId" ELSE coalesce(excluded."sourceSyncRunId", o."sourceSyncRunId") END
			${returning}
		`);
		if (skipLeased && result.rows.length < keys.length) {
			const queued = new Set(result.rows.map(row => row.entityKey));
			for (const key of keys) if (!queued.has(key)) leased.push(key);
		}
	}
	return leased;
}

type BeforeClaim = (provider: PublicationProvider) => Promise<void>;

export type PublicationJobOptions<TProvider> = {
	heartbeatIntervalMs?: number;
	provider?: TProvider;
	signal?: AbortSignal;
	workerId?: string;
	now?: () => Date;
	beforeClaim?: BeforeClaim;
};

export type PublicationClaim = {
	job: typeof publicationSyncJob.$inferSelect;
	workerId: string;
	now: () => Date;
	withHeartbeat: <T>(operation: (signal: AbortSignal) => Promise<T>) => Promise<T>;
};

/** Lease one job at a time. Announce the provider once, only on a nonempty poll. */
export async function* publicationBatch(
	database: Database,
	input: {
		provider: PublicationProvider;
		environment: PublicationEnvironment;
		worker: { batchSize: number; leaseSeconds: number };
		options: PublicationJobOptions<unknown>;
	},
): AsyncGenerator<PublicationClaim> {
	const { provider, environment, worker, options } = input;
	const { workerId = `${provider}-once-${process.pid}`, now = () => new Date(), signal } = options;
	for (let processed = 0; processed < worker.batchSize; processed++) {
		signal?.throwIfAborted();
		const job = await claimNextPublicationJob(database, {
			provider,
			environment,
			workerId,
			leaseSeconds: worker.leaseSeconds,
			claimedAt: now(),
			beforeClaim: processed === 0 ? options.beforeClaim : undefined,
			signal,
		});
		if (!job) return;
		yield {
			job,
			workerId,
			now,
			withHeartbeat: (operation) => withPublicationJobHeartbeat(database, {
				jobId: job.id,
				workerId,
				leaseSeconds: worker.leaseSeconds,
				heartbeatIntervalMs: options.heartbeatIntervalMs,
				now,
				signal,
			}, operation),
		};
		signal?.throwIfAborted();
	}
}

/** Claims one job while holding the same item lock used by admin mutations. */
export async function claimNextPublicationJob(
	database: Database,
	input: {
		provider: PublicationProvider;
		environment: PublicationEnvironment;
		workerId: string;
		leaseSeconds: number;
		claimedAt: Date;
		beforeClaim?: BeforeClaim;
		signal?: AbortSignal;
	},
) {
	const leasedTarget = alias(publicationSyncJob, "leasedPublicationTarget");
	const candidates = await database
		.select({
			id: publicationSyncJob.id,
			itemKey: publicationSyncJob.itemKey,
		})
		.from(publicationSyncJob)
		.where(
			and(
				eq(publicationSyncJob.provider, input.provider),
				eq(publicationSyncJob.environment, input.environment),
				isNull(publicationSyncJob.processedAt),
				isNull(publicationSyncJob.deadLetteredAt),
				isNull(publicationSyncJob.supersededAt),
				lte(publicationSyncJob.nextAttemptAt, input.claimedAt),
				or(
					isNull(publicationSyncJob.leaseOwner),
					lte(publicationSyncJob.leaseExpiresAt, input.claimedAt),
				),
				notExists(
					database
						.select({ id: leasedTarget.id })
						.from(leasedTarget)
						.where(
							and(
								eq(
									leasedTarget.itemKey,
									publicationSyncJob.itemKey,
								),
								eq(
									leasedTarget.provider,
									publicationSyncJob.provider,
								),
								eq(
									leasedTarget.environment,
									publicationSyncJob.environment,
								),
								isNull(leasedTarget.processedAt),
								isNull(leasedTarget.deadLetteredAt),
								isNull(leasedTarget.supersededAt),
								isNotNull(leasedTarget.leaseOwner),
								gt(
									leasedTarget.leaseExpiresAt,
									input.claimedAt,
								),
							),
						),
				),
			),
		)
		.orderBy(publicationSyncJob.nextAttemptAt, publicationSyncJob.id)
		.limit(32);
	// Check worker ownership before taking any job lock or making a provider request.
	if (candidates.length) await input.beforeClaim?.(input.provider);
	for (const candidate of candidates) {
		input.signal?.throwIfAborted();
		const claimed = await database.transaction(async (transaction) => {
			if (!(await tryLockItemMutation(transaction, candidate.itemKey))) {
				return null;
			}
			const [leasedSibling] = await transaction
				.select({ id: publicationSyncJob.id })
				.from(publicationSyncJob)
				.where(
					and(
						eq(publicationSyncJob.itemKey, candidate.itemKey),
						eq(publicationSyncJob.provider, input.provider),
						eq(publicationSyncJob.environment, input.environment),
						ne(publicationSyncJob.id, candidate.id),
						isNull(publicationSyncJob.processedAt),
						isNull(publicationSyncJob.deadLetteredAt),
						isNull(publicationSyncJob.supersededAt),
						isNotNull(publicationSyncJob.leaseOwner),
						gt(publicationSyncJob.leaseExpiresAt, input.claimedAt),
					),
				)
				.limit(1)
				.for("update");
			if (leasedSibling) return null;
			input.signal?.throwIfAborted();
			const [claimed] = await transaction
				.update(publicationSyncJob)
				.set({
					attempts: sql`${publicationSyncJob.attempts} + 1`,
					leaseOwner: input.workerId,
					leaseExpiresAt: new Date(
						input.claimedAt.getTime() + input.leaseSeconds * 1_000,
					),
					updatedAt: input.claimedAt,
				})
				.where(
					and(
						eq(publicationSyncJob.id, candidate.id),
						isNull(publicationSyncJob.processedAt),
						isNull(publicationSyncJob.deadLetteredAt),
						isNull(publicationSyncJob.supersededAt),
						lte(publicationSyncJob.nextAttemptAt, input.claimedAt),
						or(
							isNull(publicationSyncJob.leaseOwner),
							lte(
								publicationSyncJob.leaseExpiresAt,
								input.claimedAt,
							),
						),
					),
				)
				.returning();
			return claimed ?? null;
		});
		if (claimed) return claimed;
	}
	return null;
}

export type PublicationJobResult =
	| { status: "finished"; receipt: Record<string, unknown> }
	| { status: "deferred"; delayMs: number; error: string; deadLetter: boolean };

export function settlePublicationJob(
	database: Executor,
	input: { jobId: number; workerId: string; settledAt: Date; jobResult: PublicationJobResult },
) {
	const { jobId, workerId, settledAt, jobResult } = input;
	if (jobResult.status === "finished") {
		return finishPublicationJob(database, {
			jobId, workerId, finishedAt: settledAt, receipt: jobResult.receipt,
		});
	}
	return deferPublicationJob(database, {
		jobId, workerId, deferredAt: settledAt,
		delayMs: jobResult.delayMs, error: jobResult.error, deadLetter: jobResult.deadLetter,
	});
}

export async function finishPublicationJob(
	database: Executor,
	input: {
		jobId: number;
		workerId: string;
		finishedAt: Date;
		receipt: Record<string, unknown>;
	},
) {
	const [job] = await database
		.update(publicationSyncJob)
		.set({
			processedAt: input.finishedAt,
			resultReceipt: input.receipt,
			lastError: null,
			leaseOwner: null,
			leaseExpiresAt: null,
			updatedAt: input.finishedAt,
		})
		.where(
			and(
				eq(publicationSyncJob.id, input.jobId),
				eq(publicationSyncJob.leaseOwner, input.workerId),
				gt(publicationSyncJob.leaseExpiresAt, input.finishedAt),
			),
		)
		.returning();
	if (!job) throw new PublicationJobLeaseLostError();
	return job;
}

export async function deferPublicationJob(
	database: Executor,
	input: {
		jobId: number;
		workerId: string;
		deferredAt: Date;
		delayMs: number;
		error: string;
		deadLetter: boolean;
	},
) {
	const [job] = await database
		.update(publicationSyncJob)
		.set({
			deadLetteredAt: input.deadLetter ? input.deferredAt : null,
			lastError: input.error,
			nextAttemptAt: new Date(input.deferredAt.getTime() + input.delayMs),
			leaseOwner: null,
			leaseExpiresAt: null,
			updatedAt: input.deferredAt,
		})
		.where(
			and(
				eq(publicationSyncJob.id, input.jobId),
				eq(publicationSyncJob.leaseOwner, input.workerId),
				gt(publicationSyncJob.leaseExpiresAt, input.deferredAt),
			),
		)
		.returning();
	if (!job) throw new PublicationJobLeaseLostError();
	return job;
}

// A stopped request may already have reached the provider. Keep the usual
// one-minute delay without counting a shutdown against the retry budget.
const interrupted: PublicationJobResult = {
	status: "deferred",
	delayMs: 60_000,
	deadLetter: false,
	error: "Worker stopped during publication",
};

/** doi-sync-core can return a failed operation alongside successful ones.
 * Keep any acknowledgements and the previous failure count on shutdown. */
export function publicationFailure(
	patch: ProviderSyncStatePatch,
	failure: { summary: string; consecutiveCount: number },
	deadLetter: boolean,
	signal?: AbortSignal,
): Pick<PublicationSettlement, "patch" | "jobResult"> {
	if (signal?.aborted) {
		const kept = { ...patch };
		delete kept.failure;
		return { patch: kept, jobResult: interrupted };
	}
	return {
		patch,
		jobResult: {
			status: "deferred",
			delayMs: Math.min(60_000 * 2 ** Math.max(failure.consecutiveCount - 1, 0), 3_600_000),
			error: failure.summary,
			deadLetter,
		},
	};
}

export async function deferInterruptedJob(
	database: Database,
	jobId: number,
	workerId: string,
	now: Date,
	signal: AbortSignal,
): Promise<never> {
	await settlePublicationJob(database, { jobId, workerId, settledAt: now, jobResult: interrupted });
	throw signal.reason;
}

export type PublicationSettlement = {
 jobId: number;
 workerId: string;
 itemKey: string;
 canonicalRevision: number;
 patch: ProviderSyncStatePatch;
 previousState: ProviderSyncState | undefined;
 settledAt: Date;
 jobResult: PublicationJobResult;
};

function matchesPublicationTarget(target: typeof publicationTarget.$inferSelect, input: {environment?: PublicationEnvironment; providers?: readonly PublicationProvider[]; reason: PublicationJobReason}) {
 if (input.environment && target.environment !== input.environment) return false;
 if (input.providers && !input.providers.includes(target.provider)) return false;
 return input.reason !== "crossref_verified" || (target.provider === "zenodo" && target.identifierPolicy === "reuse-crossref");
}

export async function lockLatestPublicationJob(transaction: DatabaseTransaction, itemKey: string, provider: PublicationProvider, environment: PublicationEnvironment) {
 const [job] = await transaction.select().from(publicationSyncJob).where(and(
  eq(publicationSyncJob.itemKey, itemKey), eq(publicationSyncJob.provider, provider),
  eq(publicationSyncJob.environment, environment), isNull(publicationSyncJob.supersededAt),
 )).orderBy(desc(publicationSyncJob.createdAt), desc(publicationSyncJob.id)).limit(1).for("update");
 return job;
}
