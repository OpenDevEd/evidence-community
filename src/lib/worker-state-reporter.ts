import { isDeepStrictEqual } from "node:util";

export type WorkerReportMode = "progress" | "immediate" | "if-changed";

export type WorkerStateReporter<TProgress> = {
	current: () => TProgress;
	flush: () => Promise<void>;
	report: (progress: TProgress, mode?: WorkerReportMode) => Promise<void>;
};

export function createWorkerStateReporter<TProgress>(options: {
	initialProgress: TProgress;
	minimumWriteIntervalMs?: number;
	now?: () => Date;
	write: (progress: TProgress, heartbeatAt: Date) => Promise<unknown>;
}): WorkerStateReporter<TProgress> {
	const minimumWriteIntervalMs = options.minimumWriteIntervalMs ?? 1_000;
	if (
		!Number.isSafeInteger(minimumWriteIntervalMs) ||
		minimumWriteIntervalMs < 0
	) {
		throw new Error("minimumWriteIntervalMs must be a nonnegative integer");
	}
	const currentTime = options.now ?? (() => new Date());
	let progress = options.initialProgress;
	let persisted: TProgress | undefined;
	let lastWriteAt = 0;
	let queue = Promise.resolve();

	return {
		current: () => progress,
		flush: () => queue,
		report: (nextProgress, mode = "progress") => {
			progress = nextProgress;
			const heartbeatAt = currentTime();
			// Compare after earlier writes settle. A failed write must be retried,
			// and an explicit heartbeat renews the lease even when nothing changed.
			const operation = queue.then(async () => {
				if (mode === "progress" && heartbeatAt.getTime() - lastWriteAt < minimumWriteIntervalMs) return;
				if (mode === "if-changed" && isDeepStrictEqual(persisted, nextProgress)) return;
				lastWriteAt = heartbeatAt.getTime();
				persisted = undefined;
				await options.write(nextProgress, heartbeatAt);
				persisted = nextProgress;
			});
			queue = operation.catch(() => undefined);
			return operation;
		},
	};
}
