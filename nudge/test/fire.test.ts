import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { decideFire, type FireState } from "../store.ts";

const NOW = 2_000_000 as EpochMs;
const DUE = NOW as EpochMs;
const MINUTE = 60_000;

function due(over: Partial<FireState> = {}): FireState {
	return {
		prompt: "check",
		session: "w-session",
		everyMs: MINUTE,
		enabled: true,
		nextRun: DUE,
		lastStatus: "idle",
		runCount: 0,
		...over,
	};
}

it("fires a due interval slot once and moves it one interval from now", () => {
	const { fired, why, next } = decideFire(due(), DUE, "scheduler", NOW);
	assert.equal(fired, true);
	assert.equal(why, "fired");
	assert.equal(next.runCount, 1);
	assert.equal(next.lastStatus, "sent");
	assert.equal(next.lastError, undefined);
	assert.equal(next.lastRun, NOW);
	assert.equal(next.nextRun, NOW + MINUTE);
	assert.equal(next.enabled, true);
	assert.equal(next.lastSlot, DUE);
	assert.equal(next.lastClaim, "scheduler");
});

it("spends a one-shot: off, no next run, counted once", () => {
	const state = due({ everyMs: undefined, at: DUE, nextRun: DUE });
	const { fired, next } = decideFire(state, DUE, "scheduler", NOW);
	assert.equal(fired, true);
	assert.equal(next.enabled, false);
	assert.equal(next.nextRun, undefined);
	assert.equal(next.runCount, 1);
});

it("replays its own slot and refuses another claimant's", () => {
	const taken = due({ lastSlot: DUE, lastClaim: "someone-else" });
	const replay = decideFire(taken, DUE, "scheduler", NOW);
	assert.equal(replay.fired, false);
	assert.equal(replay.why, "taken");

	const mine = due({ lastSlot: DUE, lastClaim: "scheduler" });
	const again = decideFire(mine, DUE, "scheduler", NOW);
	assert.equal(again.fired, true);
	assert.equal(again.why, "replay");
});

it("refuses a stale slot, one not due yet, and an off nudge", () => {
	const stale = decideFire(due(), (NOW + MINUTE) as EpochMs, "scheduler", NOW);
	assert.equal(stale.fired, false);
	assert.equal(stale.why, "stale");

	const future = decideFire(due({ nextRun: (NOW + MINUTE) as EpochMs }), (NOW + MINUTE) as EpochMs, "scheduler", NOW);
	assert.equal(future.fired, false);
	assert.equal(future.why, "notDue");

	const off = decideFire(due({ enabled: false, nextRun: undefined }), DUE, "scheduler", NOW);
	assert.equal(off.fired, false);
	assert.equal(off.why, "off");
});

it("clears a previous failure when it fires again", () => {
	const failed = due({ lastStatus: "failed", lastError: "gone" });
	const { next } = decideFire(failed, DUE, "scheduler", NOW);
	assert.equal(next.lastStatus, "sent");
	assert.equal(next.lastError, undefined);
});
