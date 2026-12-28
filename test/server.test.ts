// The ticker kind on the server: a make writes the row and the state derives from it; the schedule checks refuse a
// bad make and a bad update; Write changes the schedule and switches the ticker; firing writes the run and moves the
// schedule; without Write nothing changes.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, epochNow, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { MIN_EVERY_MS, type TickId, TickKind } from "../contract.ts";
import { tickerPlugin } from "../plugin.ts";
import tickerServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MINUTE = MIN_EVERY_MS;

let k: KindServer<typeof TickKind>;
beforeEach(async () => {
	k = await kindServer({ name: tickerPlugin.name, root: ROOT, server: tickerServer }, TickKind, context);
});
afterEach(() => k.close());

/** A moment `ms` from now, as an epoch time. */
function inMs(ms: number): EpochMs {
	return (epochNow() + ms) as EpochMs;
}

/** Makes a ticker in Pi and gives `person` the role there; answers the ticker's id. */
async function tickerFor(input: Record<string, unknown>, where = k.pi): Promise<TickId> {
	return await k.thingIn(where, "Ticker", { prompt: "check", ...input });
}

it("writes the ticker's row on make and derives its state from it", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		await until(
			ref.tick!,
			(row) =>
				row !== undefined &&
				row.prompt === "check" &&
				row.everyMs === MINUTE &&
				row.enabled &&
				row.lastStatus === "idle" &&
				row.nextRun !== undefined &&
				row.nextRun > epochNow(),
			within("the ticker's row", ctx),
		);
	});
});

it("writes no next run for a ticker made off", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE, enabled: false });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		await until(
			ref.tick!,
			(row) => row !== undefined && !row.enabled && row.nextRun === undefined,
			within("an off ticker", ctx),
		);
	});
});

it("refuses a make with neither or both of interval and time, and a time in the past", async () => {
	await refused(k.thingIn(k.pi, "Neither", { prompt: "check" }), "invalid", "scheduleNone");
	await refused(
		k.thingIn(k.pi, "Both", { prompt: "check", everyMs: MINUTE, at: inMs(MINUTE) }),
		"invalid",
		"scheduleBoth",
	);
	await refused(k.thingIn(k.pi, "Past", { prompt: "check", at: inMs(-MINUTE) }), "invalid", "atPast");
});

it("writes a new schedule and moves the next run on update", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	const at = inMs(3 * MINUTE);
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const row = await ref.update!({ at }, ctx);
		assert.equal(row.at, at);
		assert.equal(row.everyMs, undefined, "the interval gives way to the one-shot");
		assert.equal(row.nextRun, at);
		assert.equal(row.prompt, "check", "the prompt stays when not named");
	});
});

it("clears the next run when switched off, and recomputes it when switched on", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const off = await ref.setEnabled!({ on: false }, ctx);
		assert.equal(off.enabled, false);
		assert.equal(off.nextRun, undefined);
		const before = epochNow();
		const on = await ref.setEnabled!({ on: true }, ctx);
		assert.equal(on.enabled, true);
		assert.ok(on.nextRun !== undefined && on.nextRun >= before + MINUTE, "an interval runs from now");
	});
});

it("writes a fired run, counts it and moves the schedule to its next slot", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const before = epochNow();
		const fired = await ref.tickFire!({}, ctx);
		assert.equal(fired.lastStatus, "fired");
		assert.equal(fired.runCount, 1);
		assert.ok(fired.lastRun !== undefined && fired.lastRun >= before);
		assert.ok(fired.nextRun !== undefined && fired.nextRun >= before + MINUTE, "the next slot");
		assert.equal(fired.enabled, true);
	});
});

it("turns a one-shot off when it fires", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ at: inMs(MINUTE) });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const fired = await ref.tickFire!({}, ctx);
		assert.equal(fired.enabled, false);
		assert.equal(fired.nextRun, undefined);
		assert.equal(fired.runCount, 1);
	});
});

it("refuses switching on a one-shot whose time passed, and a write from a viewer", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ at: inMs(-MINUTE), enabled: false });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		await refused(ref.setEnabled!({ on: true }, ctx), "invalid", "atPast");
	});
	// Write is gone at Viewer: the methods are not offered at all.
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, tick, async (ref) => {
		assert.equal(ref.update, undefined);
		assert.equal(ref.setEnabled, undefined);
		assert.equal(ref.tickFire, undefined);
	});
});

it("drops the ticker's row when the thing is removed", async () => {
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.things.remove({ thing: tick, workspace: k.pi }, context);
	const ann = await k.person("Ann");
	await assert.rejects(() => k.holding(ann, k.pi, tick, async () => undefined));
});
