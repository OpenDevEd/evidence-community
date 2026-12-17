import { connection, NextResponse } from "next/server";
import { shield } from "@/lib/shield";

/** Whether the gate is on, and the last ten seconds' event-loop delay, for watching a deployment. */
export async function GET() {
	await connection();
	const { config, state } = shield();
	return NextResponse.json(
		{
			mode: config.mode,
			on: state.on,
			since: new Date(state.since).toISOString(),
			recentDelaysMs: state.delays.slice(-10),
			checkedLastMinute: state.checks.reduce((sum, count) => sum + count, 0),
			thresholds: { highMs: config.highMs, lowMs: config.lowMs, onWindowS: config.onWindowS, offWindowS: config.offWindowS, offChecksPerMinute: config.offChecksPerMinute },
		},
		{ headers: { "Cache-Control": "no-store" } },
	);
}
