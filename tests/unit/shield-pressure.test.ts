import { describe, expect, it } from "vitest";

import { initialPressure, pressureConfig, stepPressure, type Second } from "@/lib/shield/pressure";

/** Runs the gate through `length` seconds and gives the seconds at which it switched. */
function switches(length: number, measure: (second: number) => Partial<Second>, mode?: string) {
	const config = pressureConfig(mode);
	let state = initialPressure(0, config.mode);
	const changes: string[] = [];
	for (let second = 1; second <= length; second += 1) {
		const step = stepPressure(state, { delayMs: 5, checked: 0, strangers: 0, ...measure(second) }, config, second * 1000);
		state = step.state;
		if (step.change) changes.push(`${step.change}@${second}`);
	}
	return changes;
}

describe("when visitors get checked", () => {
	it("is once the server has been slow for most of half a minute, not on spikes", () => {
		expect(switches(900, () => ({}))).toEqual([]);
		expect(switches(160, (second) => ({ delayMs: second > 100 ? 400 : 5 }))).toEqual(["on@124"]);
		expect(switches(600, (second) => ({ delayMs: second % 10 < 7 ? 400 : 5 }))).toEqual([]);
	});

	it("is once strangers flood a server that keeps up, and not for a busy moment or a busy library", () => {
		// 50 a second is the 3,000 a minute one crawler made of a community in December 2026.
		expect(switches(600, () => ({ strangers: 50 }))).toEqual(["on@120"]);
		expect(switches(600, (second) => ({ strangers: second < 30 ? 150 : 5 }))).toEqual([]);
		expect(switches(600, () => ({ strangers: 10 }))).toEqual([]);
	});

	it("lasts while the gate still turns a flood away, and ends ten calm minutes after", () => {
		const slowFirst = (second: number) => (second <= 30 ? 400 : 5);
		expect(switches(1_200, (second) => ({ delayMs: slowFirst(second), checked: 50 }))).toEqual(["on@30"]);
		expect(switches(1_200, (second) => ({ delayMs: slowFirst(second), checked: second < 200 ? 50 : 1 }))).toEqual(["on@30", "off@847"]);
		expect(switches(1_200, (second) => ({ delayMs: second <= 30 ? 400 : 80 }))).toEqual(["on@30"]);
		// Once more than ten minutes have gone by, one quiet minute is not the end.
		expect(switches(2_000, (second) => ({ strangers: second <= 900 ? 50 : 0, checked: second <= 900 ? 50 : 0 }))).toEqual(["on@120", "off@1560"]);
	});

	it("follows a forced mode from the first request", () => {
		expect(initialPressure(0, "on").on).toBe(true);
		expect(switches(120, () => ({ delayMs: 900, strangers: 900 }), "off")).toEqual([]);
	});
});
