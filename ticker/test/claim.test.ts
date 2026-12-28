// What claiming one slot decides, without a server: a due slot fires once, a replay of the same call gets its tick
// again without a second run, another caller gets none; an off, early or stale ticker fires nothing.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { type ClaimState, decideClaim } from "../store.ts";

const NOW = 2_000_000 as EpochMs;
const DUE = NOW as EpochMs;
const MINUTE = 60_000;

/** A ticker whose next run is due at `nextRun`. */
function due(over: Partial<ClaimState> = {}): ClaimState {
	return {
		prompt: "check",
		everyMs: MINUTE,
		enabled: true,
		nextRun: DUE,
		lastStatus: "idle",
		runCount: 0,
		...over,
	};
}

it("fires a due interval slot once and moves it one interval from now", () => {
	const { fired, why, next } = decideClaim(due(), DUE, "call-1", NOW);
	assert.equal(fired, true);
	assert.equal(why, "fired");
	assert.equal(next.runCount, 1);
	assert.equal(next.lastStatus, "fired");
	assert.equal(next.lastRun, NOW);
	assert.equal(next.nextRun, NOW + MINUTE);
	assert.equal(next.enabled, true);
	assert.equal(next.lastSlot, DUE);
	assert.equal(next.lastClaim, "call-1");
});

it("spends a one-shot: off, no next run, counted once", () => {
	const state = due({ everyMs: undefined, at: DUE, nextRun: DUE });
	const { fired, next } = decideClaim(state, DUE, "call-1", NOW);
	assert.equal(fired, true);
	assert.equal(next.enabled, false);
	assert.equal(next.nextRun, undefined);
	assert.equal(next.runCount, 1);
});

it("answers a replay by the same caller with fired true and no second run", () => {
	const first = decideClaim(due(), DUE, "call-1", NOW);
	const again = decideClaim(first.next, DUE, "call-1", NOW);
	assert.equal(again.fired, true);
	assert.equal(again.why, "replay");
	assert.equal(again.next.runCount, 1, "no second run");
});

it("gives another caller nothing for a slot already claimed", () => {
	const first = decideClaim(due(), DUE, "call-1", NOW);
	const other = decideClaim(first.next, DUE, "call-2", NOW);
	assert.equal(other.fired, false);
	assert.equal(other.why, "taken");
	assert.equal(other.next.runCount, 1);
	assert.equal(other.next.nextRun, NOW + MINUTE, "the schedule stays where the first claim moved it");
});

it("fires nothing for a ticker that is off, early, or holding another slot", () => {
	const off = decideClaim(due({ enabled: false, nextRun: undefined }), DUE, "call-1", NOW);
	assert.deepEqual([off.fired, off.why, off.next.runCount], [false, "off", 0]);
	const early = decideClaim(due({ nextRun: (NOW + MINUTE) as EpochMs }), (NOW + MINUTE) as EpochMs, "call-1", NOW);
	assert.deepEqual([early.fired, early.why, early.next.runCount], [false, "notDue", 0]);
	const stale = decideClaim(due({ nextRun: (NOW + MINUTE) as EpochMs }), DUE, "call-1", NOW);
	assert.deepEqual([stale.fired, stale.why, stale.next.runCount], [false, "stale", 0]);
	assert.equal(stale.next.nextRun, NOW + MINUTE, "a stale claim writes nothing");
});

it("leaves a one-shot armed when its claim is refused", () => {
	const early = decideClaim(
		due({ everyMs: undefined, at: (NOW + MINUTE) as EpochMs, nextRun: (NOW + MINUTE) as EpochMs }),
		(NOW + MINUTE) as EpochMs,
		"call-1",
		NOW,
	);
	assert.equal(early.fired, false);
	assert.equal(early.next.enabled, true);
	assert.equal(early.next.nextRun, NOW + MINUTE);
});
