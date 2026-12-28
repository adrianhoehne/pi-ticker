// What a waiting call does next with the ticker's row, without a worker: park only while the ticker is on and still
// holds the slot the call parked for; a stop, a moved schedule or a due slot go to `claim`, which decides.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { TickRow } from "../contract.ts";
import { REREAD_MS, waitStep } from "../wait-step.ts";

const NOW = 1_000_000 as EpochMs;
const MINUTE = 60_000;

/** A ticker row, on by default, its next run a minute from now. */
function row(over: Partial<TickRow> = {}): TickRow {
	return {
		prompt: "check",
		everyMs: MINUTE,
		enabled: true,
		nextRun: (NOW + MINUTE) as EpochMs,
		lastStatus: "idle",
		runCount: 0,
		...over,
	};
}

it("parks a fresh call for the next run, in bounded steps", () => {
	assert.deepEqual(waitStep(row(), undefined, NOW), {
		kind: "park",
		slot: NOW + MINUTE,
		until: NOW + REREAD_MS,
	});
	// A slot inside the re-read window is woken at the slot itself.
	assert.deepEqual(waitStep(row({ nextRun: (NOW + 10_000) as EpochMs }), undefined, NOW), {
		kind: "park",
		slot: NOW + 10_000,
		until: NOW + 10_000,
	});
});

it("claims a fresh call's slot when it is due", () => {
	assert.deepEqual(waitStep(row({ nextRun: NOW }), undefined, NOW), { kind: "claim", slot: NOW });
	assert.deepEqual(waitStep(row({ nextRun: (NOW - 5_000) as EpochMs }), undefined, NOW), {
		kind: "claim",
		slot: NOW - 5_000,
	});
});

it("answers off for a fresh call on a ticker that is off", () => {
	assert.deepEqual(waitStep(row({ enabled: false, nextRun: undefined }), undefined, NOW), { kind: "off" });
});

it("goes to claim when a parked call's ticker is switched off or rescheduled", () => {
	const parked = (NOW + MINUTE) as EpochMs;
	// Off while parked: the claim answers off (or a replay of my own slot), so the call ends at the next re-read.
	assert.deepEqual(waitStep(row({ enabled: false, nextRun: undefined }), parked, NOW), {
		kind: "claim",
		slot: parked,
	});
	// Moved earlier: the parked slot is stale; the claim says so and the call follows the new slot.
	assert.deepEqual(waitStep(row({ everyMs: MINUTE, nextRun: (NOW + 10_000) as EpochMs }), parked, NOW), {
		kind: "claim",
		slot: parked,
	});
	// Moved later: same.
	assert.deepEqual(waitStep(row({ nextRun: (NOW + 5 * MINUTE) as EpochMs }), parked, NOW), {
		kind: "claim",
		slot: parked,
	});
});

it("parks again while the parked slot still stands, and claims it once due", () => {
	const parked = (NOW + 5 * MINUTE) as EpochMs;
	assert.deepEqual(waitStep(row({ nextRun: parked }), parked, NOW), {
		kind: "park",
		slot: parked,
		until: NOW + REREAD_MS,
	});
	assert.deepEqual(waitStep(row({ nextRun: parked }), parked, parked), { kind: "claim", slot: parked });
});
