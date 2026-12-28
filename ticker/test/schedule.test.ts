// The ticker's schedule rules, without a server: when a ticker that is on runs next, and the refusals of a schedule
// with neither or both of interval and time, or a one-shot time already gone.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { refused } from "@earendil-works/pi-roam/v1/testing";
import { MAX_EVERY_MS, MIN_EVERY_MS } from "../contract.ts";
import { nextRunOf } from "../store.ts";

const NOW = 1_000_000 as EpochMs;
const MINUTE = MIN_EVERY_MS;

it("runs an interval ticker one interval from now, and a one-shot at its time", () => {
	assert.equal(nextRunOf({ everyMs: MINUTE }, true, NOW), NOW + MINUTE);
	const at = (NOW + 10 * MINUTE) as EpochMs;
	assert.equal(nextRunOf({ at }, true, NOW), at);
});

it("runs an off ticker never", () => {
	assert.equal(nextRunOf({ everyMs: MINUTE }, false, NOW), null);
	assert.equal(nextRunOf({ at: (NOW + MINUTE) as EpochMs }, false, NOW), null);
});

it("refuses a schedule-less ticker, a doubled schedule and a past one-shot even while it is off", async () => {
	await refused(
		Promise.resolve().then(() => nextRunOf({}, false, NOW)),
		"invalid",
		"scheduleNone",
	);
	await refused(
		Promise.resolve().then(() => nextRunOf({ everyMs: MINUTE, at: (NOW + MINUTE) as EpochMs }, false, NOW)),
		"invalid",
		"scheduleBoth",
	);
	await refused(
		Promise.resolve().then(() => nextRunOf({ at: NOW }, false, NOW)),
		"invalid",
		"atPast",
	);
});

it("refuses a schedule with neither or both, and a one-shot time in the past", async () => {
	await refused(
		Promise.resolve().then(() => nextRunOf({}, true, NOW)),
		"invalid",
		"scheduleNone",
	);
	await refused(
		Promise.resolve().then(() => nextRunOf({ everyMs: MINUTE, at: (NOW + MINUTE) as EpochMs }, true, NOW)),
		"invalid",
		"scheduleBoth",
	);
	await refused(
		Promise.resolve().then(() => nextRunOf({ at: NOW }, true, NOW)),
		"invalid",
		"atPast",
	);
});

it("keeps the interval bounds of the kind", () => {
	assert.equal(MIN_EVERY_MS, 60_000);
	assert.equal(MAX_EVERY_MS, 2_592_000_000);
});
