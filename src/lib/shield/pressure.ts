// Whether this server is under pressure: how long work waits on Node's event loop, measured every second.
// Latency against the server's own capacity is what production overload control watches (Netflix's concurrency
// limits, Envoy's adaptive concurrency, Uber's CoDel-based shedder, Fastify's under-pressure), not request counts:
// a flood that the server absorbs is no emergency, and a slow server with little traffic is one.
//
// It switches on quickly (most of the last `onWindowS` seconds were slow) and off slowly (`offWindowS` seconds of
// calm, with few visitors still being checked), so a flood the gate is holding back doesn't switch it off.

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
	offWindowS: number;
	/** The most of the last `offWindowS` seconds that may reach `lowMs` for it to switch off. */
	offShare: number;
	/** The most visitors checked in the last minute for it to switch off: more means the flood is still there. */
	offChecksPerMinute: number;
};

export type PressureState = {
	on: boolean;
	/** When it last switched, in milliseconds. */
	since: number;
	/** Each second's 99th percentile delay, newest last, at most `offWindowS` of them. */
	delays: number[];
	/** Each second's count of visitors checked, newest last, at most 60. */
	checks: number[];
};

export type PressureChange = "on" | "off" | null;

/** A forced "on" holds from the first request, not from the first measured second. */
export const initialPressure = (now: number, mode: PressureMode = "auto"): PressureState => ({ on: mode === "on", since: now, delays: [], checks: [] });

const keepLast = (values: number[], value: number, size: number) => [...values.slice(Math.max(0, values.length - size + 1)), value];

/** The state after one more second, and whether it switched. */
export function stepPressure(state: PressureState, delayMs: number, checked: number, config: PressureConfig, now: number): { state: PressureState; change: PressureChange } {
	const delays = keepLast(state.delays, delayMs, config.offWindowS);
	const checks = keepLast(state.checks, checked, 60);
	const next = { ...state, delays, checks };
	const wanted = wantsOn(next, config, now);
	if (wanted === state.on) return { state: next, change: null };
	return { state: { ...next, on: wanted, since: now }, change: wanted ? "on" : "off" };
}

/** Whether the gate should be on after this second. A forced mode wins over the measurements. */
function wantsOn(state: PressureState, config: PressureConfig, now: number) {
	if (config.mode !== "auto") return config.mode === "on";
	return state.on ? staysOn(state, config, now) : switchesOn(state.delays, config);
}

/** Most of the last `onWindowS` seconds were slow. */
function switchesOn(delays: number[], config: PressureConfig) {
	if (delays.length < config.onWindowS) return false;
	const slow = delays.slice(-config.onWindowS).filter((delay) => delay >= config.highMs).length;
	return slow >= Math.ceil(config.onShare * config.onWindowS);
}

/** Not yet `offWindowS` seconds on, or not calm through them, or still checking many visitors. */
function staysOn(state: PressureState, config: PressureConfig, now: number) {
	if (now - state.since < config.offWindowS * 1000 || state.delays.length < config.offWindowS) return true;
	const busy = state.delays.filter((delay) => delay >= config.lowMs).length;
	return busy > Math.floor(config.offShare * config.offWindowS) || sum(state.checks) > config.offChecksPerMinute;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

const usable = (parsed: number) => Number.isFinite(parsed) && parsed >= 0;

const number = (value: string | undefined, fallback: number) => (value && usable(Number(value)) ? Number(value) : fallback);

/** The settings, from SHIELD_* environment variables where set. */
export function pressureConfig(env: Record<string, string | undefined> = process.env): PressureConfig {
	const mode = env.SHIELD_MODE === "on" || env.SHIELD_MODE === "off" ? env.SHIELD_MODE : "auto";
	return {
		mode,
		highMs: number(env.SHIELD_HIGH_DELAY_MS, 200),
		lowMs: number(env.SHIELD_LOW_DELAY_MS, 50),
		onWindowS: Math.max(1, Math.round(number(env.SHIELD_ON_WINDOW_S, 30))),
		onShare: Math.min(1, number(env.SHIELD_ON_SHARE, 0.8)),
		offWindowS: Math.max(1, Math.round(number(env.SHIELD_OFF_WINDOW_S, 600))),
		offShare: Math.min(1, number(env.SHIELD_OFF_SHARE, 0.05)),
		offChecksPerMinute: number(env.SHIELD_OFF_CHECKS_PER_MINUTE, 600),
	};
}
