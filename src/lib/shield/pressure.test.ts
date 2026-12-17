import assert from "node:assert/strict";
import test from "node:test";
import { initialPressure, pressureConfig, stepPressure, type PressureConfig, type PressureState } from "./pressure";

const config: PressureConfig = { ...pressureConfig({}), onWindowS: 30, offWindowS: 600 };

/** Runs one second per delay and reports the seconds at which it switched. */
function run(delays: number[], checks: (second: number) => number = () => 0, from: PressureState = initialPressure(0), settings = config) {
	let state = from;
	const switches: string[] = [];
	delays.forEach((delay, index) => {
		const second = index + 1;
		const step = stepPressure(state, delay, checks(second), settings, second * 1000);
		state = step.state;
		if (step.change) switches.push(`${step.change}@${second}`);
	});
	return { state, switches };
}

const seconds = (count: number, delay: number) => Array.from({ length: count }, () => delay);

test("a calm server never switches on", () => {
	assert.deepEqual(run(seconds(900, 5)).switches, []);
});

test("a server that stays slow switches on once the window has been slow", () => {
	assert.deepEqual(run([...seconds(100, 5), ...seconds(60, 400)]).switches, ["on@124"]);
});

test("short slow spikes don't switch it on", () => {
	const spiky = Array.from({ length: 600 }, (_, index) => (index % 10 < 7 ? 400 : 5));
	assert.deepEqual(run(spiky).switches, []);
});

test("it stays on while the gate is still turning a flood away, however calm the server looks", () => {
	const { switches } = run([...seconds(30, 400), ...seconds(1200, 5)], (second) => (second > 30 ? 50 : 0));
	assert.deepEqual(switches, ["on@30"]);
});

test("it switches off after the calm window once the flood has gone", () => {
	const { switches } = run([...seconds(30, 400), ...seconds(1200, 5)], (second) => (second > 30 && second < 200 ? 50 : 1));
	assert.deepEqual(switches, ["on@30", "off@630"]);
});

test("a server that is still busy, though not slow, stays on", () => {
	const { switches } = run([...seconds(30, 400), ...seconds(1200, 80)]);
	assert.deepEqual(switches, ["on@30"]);
});

test("a forced mode wins over the measurements", () => {
	assert.deepEqual(run(seconds(5, 5), undefined, undefined, { ...config, mode: "on" }).switches, ["on@1"]);
	assert.deepEqual(run(seconds(120, 900), undefined, undefined, { ...config, mode: "off" }).switches, []);
});

test("settings come from the environment, with defaults for anything unset or invalid", () => {
	const settings = pressureConfig({ SHIELD_MODE: "on", SHIELD_HIGH_DELAY_MS: "250", SHIELD_ON_WINDOW_S: "-3", SHIELD_ON_SHARE: "abc" });
	assert.equal(settings.mode, "on");
	assert.equal(settings.highMs, 250);
	assert.equal(settings.onWindowS, 30);
	assert.equal(settings.onShare, 0.8);
	assert.equal(pressureConfig({ SHIELD_MODE: "sometimes" }).mode, "auto");
});

test("a forced on holds from the very first request", () => {
	assert.equal(initialPressure(0, "on").on, true);
	assert.equal(initialPressure(0, "auto").on, false);
});
