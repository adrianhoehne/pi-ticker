// The ticker clock: the one loop that wakes due tickers by sending a session an input. Its time, its waiting and its
// sending are injected (`ClockDeps`), so a test drives it without wall-clock time and without a model.
import type { EpochMs, ThingId } from "@earendil-works/pi-roam/v1";
import type { TickRow, TickStatusValue } from "./contract.ts";

/** A ticker the clock can run: its thing and its row. */
export interface ClockJob {
	readonly thing: ThingId;
	readonly row: TickRow;
}

/** How a send went: delivered, refused because the target's work ended, or refused for another reason. */
export type FireOutcome =
	| { readonly ok: true }
	| { readonly ok: false; readonly ended: boolean; readonly message: string };

/** One run's outcome as the store writes it. */
export interface Recorded {
	readonly thing: ThingId;
	readonly status: TickStatusValue;
	readonly error?: string;
	/** Left out: the row keeps its last run (a skipped slot has none). */
	readonly lastRun?: EpochMs;
	readonly nextRun?: EpochMs;
	readonly enabled?: boolean;
	readonly countRun: boolean;
}

/** What the clock reads and writes, injected. */
export interface ClockDeps {
	now(): EpochMs;
	/** Waits, woken by the context's abort signal. */
	sleep(ms: number, signal: AbortSignal | undefined): Promise<void>;
	/** Every ticker that is on, as the store has it. */
	jobs(): Promise<ClockJob[]>;
	/** Sends the prompt to the ticker's target session. */
	fire(job: ClockJob, requestId: string): Promise<FireOutcome>;
	/** Writes one run's outcome. */
	record(outcome: Recorded): Promise<void>;
}

/** How long the clock waits before it reads the tickers again while none is due. */
export const REREAD_MS = 60_000;

/** The request id of a ticker's scheduled slot: the same for a retried fire of that slot. */
export function slotRequestId(thing: ThingId, slot: EpochMs): string {
	return `ticker:${thing}:${slot}`;
}

/** The request id of a ticker's manual run at `now`. */
export function manualRequestId(thing: ThingId, now: EpochMs): string {
	return `ticker:${thing}:now:${now}`;
}

/**
 * The store writes after a scheduled run of `row` on slot `slot` at `now`: a one-shot is spent after its attempt,
 * an interval moves to its next slot, a refused send that did not end the session keeps the schedule.
 */
export function afterFire(thing: ThingId, row: TickRow, outcome: FireOutcome, now: EpochMs): Recorded {
	const interval = row.everyMs !== undefined;
	if (outcome.ok) {
		return interval
			? { thing, status: "success", lastRun: now, nextRun: (now + row.everyMs!) as EpochMs, countRun: true }
			: { thing, status: "success", lastRun: now, enabled: false, countRun: true };
	}
	const base = { thing, status: "failed" as const, error: outcome.message, lastRun: now, countRun: true };
	if (outcome.ended) return { ...base, enabled: false, nextRun: undefined };
	// A refused send that did not end the session: an interval waits for its next slot, a one-shot is spent.
	return interval
		? { ...base, nextRun: (now + row.everyMs!) as EpochMs }
		: { ...base, enabled: false, nextRun: undefined };
}

/** Whether an interval ticker's slot `slot` is more than one interval behind `now`: its missed slots are skipped. */
export function missedSlots(row: TickRow, slot: EpochMs, now: EpochMs): boolean {
	return row.everyMs !== undefined && now - slot > row.everyMs;
}

/** Runs one due ticker: skips missed interval slots, else fires it and records the outcome. */
export async function tick(deps: ClockDeps, job: ClockJob): Promise<void> {
	const slot = job.row.nextRun;
	if (slot === undefined) return;
	const now = deps.now();
	if (missedSlots(job.row, slot, now)) {
		await deps.record({
			thing: job.thing,
			status: "skipped",
			nextRun: (now + job.row.everyMs!) as EpochMs,
			countRun: false,
		});
		return;
	}
	const outcome = await deps.fire(job, slotRequestId(job.thing, slot));
	await deps.record(afterFire(job.thing, job.row, outcome, deps.now()));
}

/** The clock's loop: wait until the earliest ticker is due, run every due ticker, repeat. Ends on abort. */
export async function runTickClock(deps: ClockDeps, signal: AbortSignal | undefined): Promise<void> {
	for (;;) {
		const now = deps.now();
		const jobs = await deps.jobs();
		const on = jobs.filter((job) => job.row.enabled && job.row.nextRun !== undefined);
		const due = on.filter((job) => job.row.nextRun! <= now).sort((a, b) => a.row.nextRun! - b.row.nextRun!);
		if (due.length > 0) {
			for (const job of due) await tick(deps, job);
			continue;
		}
		const soonest = on.reduce<EpochMs | undefined>(
			(min, job) => (min === undefined || job.row.nextRun! < min ? job.row.nextRun! : min),
			undefined,
		);
		const wait = soonest === undefined ? REREAD_MS : Math.max(1, Math.min(REREAD_MS, soonest - deps.now()));
		try {
			await deps.sleep(wait, signal);
		} catch (error) {
			if (signal?.aborted === true) return;
			throw error;
		}
	}
}
