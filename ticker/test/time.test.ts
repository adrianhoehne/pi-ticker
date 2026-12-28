// How the ticker's times and intervals are written and read: local wall-clock time for people, whole minutes for an
// interval. The browser and the form share these helpers.
import assert from "node:assert/strict";
import { it } from "node:test";

// A zone with an offset and daylight saving: the formatting bug only shows there.
process.env.TZ = "Europe/Berlin";

import { formatLocal, minutesOf, parseLocal, parseMinutes } from "../time.ts";

it("writes a local time, not UTC", () => {
	// 13:30 UTC is 14:30 in Berlin (winter).
	assert.equal(formatLocal(Date.UTC(2026, 0, 15, 13, 30)), "2026-01-15 14:30");
	// 13:30 UTC is 15:30 in Berlin (summer).
	assert.equal(formatLocal(Date.UTC(2026, 6, 15, 13, 30)), "2026-07-15 15:30");
});

it("reads a local time back to the same moment", () => {
	assert.equal(parseLocal("2026-01-15 14:30"), Date.UTC(2026, 0, 15, 13, 30));
	const at = Date.UTC(2026, 6, 15, 13, 30);
	assert.equal(parseLocal(formatLocal(at)), at);
});

it("refuses text that is no time, and a date that does not exist", () => {
	for (const text of ["", "morgen", "15.01.2026 14:30", "2026-01-15", "2026-01-15 14", "2026-01-15 25:00"]) {
		assert.equal(parseLocal(text), undefined, text);
	}
	assert.equal(parseLocal("2026-02-30 10:00"), undefined);
});

it("takes whole minutes from 1 to 43200 for an interval", () => {
	assert.equal(parseMinutes("15"), 15);
	assert.equal(parseMinutes(" 30 "), 30);
	assert.equal(parseMinutes("43200"), 43_200);
	for (const text of ["", "0", "-5", "1.5", "43201", "eine Stunde", "1e2"]) {
		assert.equal(parseMinutes(text), undefined, text);
	}
	assert.equal(minutesOf(15 * 60_000), "15");
	// An interval set by a tool to an odd value shows cleanly: whole minutes, or up to two decimals.
	assert.equal(minutesOf(60_001), "1");
	assert.equal(minutesOf(90_000), "1.5");
});
