// Whether visitors get checked: while this server is under pressure, or while far more requests come from strangers than
// a library's readers make.
//
// Pressure is how long work waits on Node's event loop, measured every second.
// Latency against the server's own capacity is what production overload control watches (Netflix's concurrency
// limits, Envoy's adaptive concurrency, Uber's CoDel-based shedder, Fastify's under-pressure), not request counts:
// a slow server with little traffic is an emergency too.
//
// A flood the server absorbs still costs: in December 2026 one crawler made 97% of a community's requests for days,
// about 3,000 a minute, and never slowed it enough to count. Hence the second reason.
//
// It switches on quickly and off slowly: `offWindowS` seconds after the last sign of a flood. Visitors still being
// checked are such a sign, so a flood the gate is holding back doesn't switch it off.

export type PressureMode = "auto" | "on" | "off";

export type PressureConfig = {
	mode: PressureMode;
	/** A second whose 99th percentile event-loop delay reaches this many milliseconds counts as slow. */
	highMs: number;
	/** And one below this counts as calm. */
	lowMs: number;
	onWindowS: number;
	/** The share of the last `onWindowS` seconds that must be slow to switch on. */
	onShare: number;
	/** And so does this many requests a minute from strangers, on average over `floodWindowS` seconds. */
	floodPerMinute: number;
	floodWindowS: number;
	offWindowS: number;
	/** The most of the last `offWindowS` seconds that may reach `lowMs` for it to switch off. */
	offShare: number;
	/** More visitors checked than this in the last minute means the flood is still there. */
	offChecksPerMinute: number;
};

export type PressureState = {
	on: boolean;
	/** When a flood was last seen, in milliseconds. */
	busyAt: number;
	/** Each second's 99th percentile delay, newest last, at most `offWindowS` of them. */
	delays: number[];
	/** Each second's count of visitors checked, newest last, at most 60. */
	checks: number[];
	/** Each second's count of requests from strangers, newest last, at most `floodWindowS`. */
	strangers: number[];
};

/** What one second measured. */
export type Second = {
	delayMs: number;
	checked: number;
	/** Requests by visitors with neither a pass nor a session, checked or not. */
	strangers: number;
};

export type PressureChange = "on" | "off" | null;

/** A forced "on" holds from the first request, not from the first measured second. */
export const initialPressure = (now: number, mode: PressureMode = "auto"): PressureState => ({ on: mode === "on", busyAt: now, delays: [], checks: [], strangers: [] });

const keepLast = (values: number[], value: number, size: number) => [...values.slice(Math.max(0, values.length - size + 1)), value];

/** The state after one more second, and whether it switched. */
export function stepPressure(state: PressureState, second: Second, config: PressureConfig, now: number): { state: PressureState; change: PressureChange } {
	const delays = keepLast(state.delays, second.delayMs, config.offWindowS);
	const checks = keepLast(state.checks, second.checked, 60);
	const strangers = keepLast(state.strangers, second.strangers, config.floodWindowS);
	const measured = { ...state, delays, checks, strangers };
	const next = isBusy(measured, config) ? { ...measured, busyAt: now } : measured;
	const wanted = wantsOn(next, config, now);
	if (wanted === state.on) return { state: next, change: null };
	return { state: { ...next, on: wanted }, change: wanted ? "on" : "off" };
}

/** Whether the gate should be on after this second. A forced mode wins over the measurements. */
function wantsOn(state: PressureState, config: PressureConfig, now: number) {
	if (config.mode !== "auto") return config.mode === "on";
	return state.on ? staysOn(state, config, now) : isSlow(state.delays, config) || isFlooded(state.strangers, config);
}

/** Most of the last `onWindowS` seconds were slow. */
function isSlow(delays: number[], config: PressureConfig) {
	if (delays.length < config.onWindowS) return false;
	const slow = delays.slice(-config.onWindowS).filter((delay) => delay >= config.highMs).length;
	return slow >= Math.ceil(config.onShare * config.onWindowS);
}

/** Strangers made more requests than the limit, over the whole window: a short burst is people, not a flood. */
function isFlooded(strangers: number[], config: PressureConfig) {
	return sum(strangers) >= (config.floodPerMinute * config.floodWindowS) / 60;
}

/** Whether this second still shows a flood: a slow server, many strangers, or many visitors being checked. */
const isBusy = (state: PressureState, config: PressureConfig) =>
	isSlow(state.delays, config) || isFlooded(state.strangers, config) || sum(state.checks) > config.offChecksPerMinute;

/** Less than `offWindowS` seconds since a flood was last seen, or the server not calm through them. */
function staysOn(state: PressureState, config: PressureConfig, now: number) {
	if (now - state.busyAt < config.offWindowS * 1000 || state.delays.length < config.offWindowS) return true;
	const busy = state.delays.filter((delay) => delay >= config.lowMs).length;
	return busy > Math.floor(config.offShare * config.offWindowS);
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The limits. `SHIELD_MODE=on|off` forces the gate either way, for a test. */
export function pressureConfig(mode = process.env.SHIELD_MODE): PressureConfig {
	return {
		mode: mode === "on" || mode === "off" ? mode : "auto",
		highMs: 200,
		lowMs: 50,
		onWindowS: 30,
		onShare: 0.8,
		// A page view is some 40 to 60 requests, prefetches included. The busiest communities see 200 to 500 a minute.
		floodPerMinute: 2_000,
		floodWindowS: 180,
		offWindowS: 600,
		offShare: 0.05,
		offChecksPerMinute: 600,
	};
}
