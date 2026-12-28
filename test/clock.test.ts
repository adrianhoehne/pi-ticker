// The ticker clock's rules, without a server and without wall-clock time: time, waiting and sending are injected, so
// each case drives the loop to the state it proves.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, ThingId } from "@earendil-works/pi-roam/v1";
import {
	afterFire,
	type ClockDeps,
	type ClockJob,
	type FireOutcome,
	missedSlots,
	REREAD_MS,
	type Recorded,
	runTickClock,
	slotRequestId,
} from "../clock.ts";
import type { TickRow } from "../contract.ts";

const MINUTE = 60_000;
const THING = "thing-1" as ThingId;

/** A ticker's row with the fields a case does not name left at their start values. */
function ticker(over: Partial<TickRow> = {}): TickRow {
	return {
		target: "session-1" as TickRow["target"],
		prompt: "check",
		enabled: true,
		lastStatus: "idle",
		runCount: 0,
		...over,
	};
}

/** A test clock: time runs only when its `sleep` runs; a loop stops once it slept `stops` times. */
function harness(jobs: ClockJob[], outcome: FireOutcome, start = MINUTE) {
	let time = start as EpochMs;
	const fires: { thing: ThingId; requestId: string }[] = [];
	const records: Recorded[] = [];
	const sleeps: number[] = [];
	const controller = new AbortController();
	let stops = 1;
	/** Applies a recorded outcome to the job it names, as the store would. */
	const apply = (recorded: Recorded) => {
		records.push(recorded);
		const job = jobs.find((one) => one.thing === recorded.thing);
		if (job === undefined) return;
		const row = job.row;
		const next: TickRow = {
			...row,
			lastStatus: recorded.status,
			...(recorded.error === undefined ? {} : { lastError: recorded.error }),
			...(recorded.lastRun === undefined ? {} : { lastRun: recorded.lastRun }),
			...(recorded.nextRun === undefined ? { nextRun: undefined } : { nextRun: recorded.nextRun }),
			...(recorded.enabled === undefined ? {} : { enabled: recorded.enabled }),
			runCount: row.runCount + (recorded.countRun ? 1 : 0),
		};
		(job as { row: TickRow; thing: ThingId }).row = next;
	};
	const deps: ClockDeps = {
		now: () => time,
		sleep: async (ms, signal) => {
			sleeps.push(ms);
			time = (time + ms) as EpochMs;
			if (--stops <= 0) {
				controller.abort();
				throw new Error("stopped");
			}
			if (signal?.aborted === true) throw new Error("aborted");
		},
		jobs: async () => jobs,
		fire: async (job, requestId) => {
			fires.push({ thing: job.thing, requestId });
			return outcome;
		},
		record: async (recorded) => apply(recorded),
	};
	return { deps, fires, records, sleeps, signal: controller.signal, now: () => time };
}

it("fires a due interval ticker once with its slot's request id and moves it to the next slot", async () => {
	const job: ClockJob = {
		thing: THING,
		row: ticker({ everyMs: MINUTE, nextRun: MINUTE as EpochMs }),
	};
	const h = harness([job], { ok: true });
	await runTickClock(h.deps, h.signal);
	assert.deepEqual(h.fires, [{ thing: THING, requestId: slotRequestId(THING, MINUTE as EpochMs) }]);
	assert.equal(h.records.length, 1);
	assert.deepEqual(h.records[0], {
		thing: THING,
		status: "success",
		lastRun: MINUTE,
		nextRun: 2 * MINUTE,
		countRun: true,
	});
});

it("fires a one-shot once and turns it off", async () => {
	const job: ClockJob = { thing: THING, row: ticker({ at: MINUTE as EpochMs, nextRun: MINUTE as EpochMs }) };
	const h = harness([job], { ok: true });
	await runTickClock(h.deps, h.signal);
	assert.equal(h.fires.length, 1);
	assert.deepEqual(h.records[0], {
		thing: THING,
		status: "success",
		lastRun: MINUTE,
		enabled: false,
		countRun: true,
	});
	assert.equal(h.records[0]?.nextRun, undefined, "no next run");
});

it("turns the ticker off when the target session's work ended", async () => {
	const job: ClockJob = { thing: THING, row: ticker({ everyMs: MINUTE, nextRun: MINUTE as EpochMs }) };
	const h = harness([job], { ok: false, ended: true, message: "sessions: this session's work ended" });
	await runTickClock(h.deps, h.signal);
	assert.equal(h.fires.length, 1);
	assert.deepEqual(h.records[0], {
		thing: THING,
		status: "failed",
		error: "sessions: this session's work ended",
		lastRun: MINUTE,
		nextRun: undefined,
		enabled: false,
		countRun: true,
	});
});

it("keeps an interval ticker's schedule after another refusal, and spends a one-shot", async () => {
	const interval = afterFire(
		THING,
		ticker({ everyMs: MINUTE, nextRun: MINUTE as EpochMs }),
		{ ok: false, ended: false, message: "busy" },
		MINUTE as EpochMs,
	);
	assert.deepEqual(interval, {
		thing: THING,
		status: "failed",
		error: "busy",
		lastRun: MINUTE,
		nextRun: 2 * MINUTE,
		countRun: true,
	});
	const oneShot = afterFire(
		THING,
		ticker({ at: MINUTE as EpochMs, nextRun: MINUTE as EpochMs }),
		{ ok: false, ended: false, message: "busy" },
		MINUTE as EpochMs,
	);
	assert.deepEqual(oneShot, {
		thing: THING,
		status: "failed",
		error: "busy",
		lastRun: MINUTE,
		enabled: false,
		nextRun: undefined,
		countRun: true,
	});
});

it("skips missed interval slots without firing and jumps to the next slot", async () => {
	// The clock starts at 10 minutes; the slot was 5 minutes ago, two intervals of a minute missed.
	const start = 10 * MINUTE;
	const job: ClockJob = {
		thing: THING,
		row: ticker({ everyMs: MINUTE, nextRun: (8 * MINUTE) as EpochMs, lastRun: (7 * MINUTE) as EpochMs }),
	};
	const h = harness([job], { ok: true }, start);
	await runTickClock(h.deps, h.signal);
	assert.equal(h.fires.length, 0, "no prompt for the missed slots");
	assert.deepEqual(h.records[0], {
		thing: THING,
		status: "skipped",
		nextRun: start + MINUTE,
		countRun: false,
	});
});

it("fires a one-shot once late when its time passed while the server was down", async () => {
	const start = 10 * MINUTE;
	const job: ClockJob = { thing: THING, row: ticker({ at: MINUTE as EpochMs, nextRun: MINUTE as EpochMs }) };
	assert.equal(missedSlots(job.row, MINUTE as EpochMs, start as EpochMs), false);
	const h = harness([job], { ok: true }, start);
	await runTickClock(h.deps, h.signal);
	assert.equal(h.fires.length, 1);
	assert.equal(h.records[0]?.status, "success");
	assert.equal(h.records[0]?.lastRun, start, "the run's time is now");
});

it("fires a ticker that is off never, and reads the tickers again while none is due", async () => {
	const off: ClockJob = {
		thing: THING,
		row: ticker({ enabled: false, everyMs: MINUTE, nextRun: MINUTE as EpochMs }),
	};
	const later: ClockJob = {
		thing: "thing-2" as ThingId,
		row: ticker({ everyMs: MINUTE, nextRun: (5 * MINUTE) as EpochMs }),
	};
	const h = harness([off, later], { ok: true });
	await runTickClock(h.deps, h.signal);
	assert.equal(h.fires.length, 0, "nothing due before the slot");
	assert.equal(h.sleeps[0], REREAD_MS, "waiting for a new ticker, read again in a minute");
	// Only the earliest due ticker's slot counts, and a ticker turned off is never woken.
	assert.ok(h.sleeps.every((ms) => ms <= REREAD_MS && ms > 0));
});
