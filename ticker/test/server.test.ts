// The ticker kind on the server: a make writes the row and the state derives from it; the schedule checks refuse a
// bad make and a bad update; Write changes the schedule and switches the ticker; firing writes the run and moves the
// schedule; without Write nothing changes.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, epochNow, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { MIN_EVERY_MS, type TickId, TickKind } from "../contract.ts";
import { tickerPlugin } from "../plugin.ts";
import tickerServer from "../server.ts";
import { TickerStore } from "../store.ts";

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

it("refuses an off ticker without a schedule and an off ticker's one-shot in the past", async () => {
	await refused(k.thingIn(k.pi, "NoPlan", { prompt: "check", enabled: false }), "invalid", "scheduleNone");
	await refused(
		k.thingIn(k.pi, "OffPast", { prompt: "check", at: inMs(-MINUTE), enabled: false }),
		"invalid",
		"atPast",
	);
});

it("claims a due one-shot: writes the run, counts it and turns the ticker off", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ at: inMs(120) });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await sleep(220);
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const due = ref.tick!.value.nextRun!;
		const before = epochNow();
		const claimed = await ref.claim!({ slot: due, by: "call-1" }, ctx);
		assert.equal(claimed.fired, true);
		assert.equal(claimed.why, "fired");
		assert.equal(claimed.row.lastStatus, "fired");
		assert.equal(claimed.row.runCount, 1);
		assert.ok(claimed.row.lastRun !== undefined && claimed.row.lastRun >= before);
		assert.equal(claimed.row.enabled, false);
		assert.equal(claimed.row.nextRun, undefined);
	});
});

it("claims a slot once for another caller, and answers the same caller's replay", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ at: inMs(120) });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await sleep(220);
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const due = ref.tick!.value.nextRun!;
		const first = await ref.claim!({ slot: due, by: "call-1" }, ctx);
		assert.equal(first.fired, true);
		const replay = await ref.claim!({ slot: due, by: "call-1" }, ctx);
		assert.equal(replay.fired, true, "the same call gets its tick again");
		assert.equal(replay.why, "replay");
		assert.equal(replay.row.runCount, 1, "and writes no second run");
		const other = await ref.claim!({ slot: due, by: "call-2" }, ctx);
		assert.equal(other.fired, false, "another caller gets none");
		assert.equal(other.why, "taken");
		assert.equal(other.row.runCount, 1);
	});
});

it("does not fire a ticker that is off, not yet due, or for a slot it does not hold", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		const due = ref.tick!.value.nextRun!;
		const stale = await ref.claim!({ slot: (due - 1000) as EpochMs, by: "call-1" }, ctx);
		assert.equal(stale.fired, false, "a stale slot");
		assert.equal(stale.why, "stale");
		assert.equal(stale.row.runCount, 0);
		const early = await ref.claim!({ slot: due, by: "call-1" }, ctx);
		assert.equal(early.fired, false, "not yet due");
		assert.equal(early.why, "notDue");
		assert.equal(early.row.runCount, 0);
		await ref.setEnabled!({ on: false }, ctx);
		const off = await ref.claim!({ slot: due, by: "call-1" }, ctx);
		assert.equal(off.fired, false, "a ticker that is off");
		assert.equal(off.why, "off");
		assert.equal(off.row.runCount, 0);
		assert.equal(off.row.nextRun, undefined, "and it gets no next run from a claim");
	});
});

it("refuses switching on a one-shot whose time passed, and a write from a viewer", async () => {
	const ann = await k.person("Ann");
	const tick = await tickerFor({ at: inMs(120) });
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "participant");
	await sleep(220);
	await k.holding(ann, k.pi, tick, async (ref, ctx) => {
		// Spend the one-shot: its time is now gone and it is off.
		await ref.claim!({ slot: ref.tick!.value.nextRun!, by: "call-1" }, ctx);
		await refused(ref.setEnabled!({ on: true }, ctx), "invalid", "atPast");
	});
	// Write is gone at Viewer: the methods are not offered at all.
	await k.role(k.pi, tick, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, tick, async (ref) => {
		assert.equal(ref.update, undefined);
		assert.equal(ref.setEnabled, undefined);
		assert.equal(ref.claim, undefined);
	});
});

it("drops the ticker's row when the thing is removed, and dropping it again is safe", async () => {
	const tick = await tickerFor({ everyMs: MINUTE });
	await k.things.remove({ thing: tick, workspace: k.pi }, context);
	const rowsLeft = () =>
		k.host.root(async (ctx) => {
			const store = await ctx.get(TickerStore, {});
			return (await store.rows.one.page({ thing: tick }, 1, ctx)).items.length;
		}, context);
	// `deleted` runs right after the remove commits, not inside the remove call: wait for the row to go.
	for (let tries = 0; tries < 100 && (await rowsLeft()) !== 0; tries++) await sleep(20);
	assert.equal(await rowsLeft(), 0, "the store row went with the thing");
	// The things layer may run `deleted` again: a second drop is a no-op.
	await k.host.root(async (ctx) => {
		const store = await ctx.get(TickerStore, {});
		await store.drop({ thing: tick }, ctx);
		await store.drop({ thing: tick }, ctx);
	}, context);
	const ann = await k.person("Ann");
	await assert.rejects(() => k.holding(ann, k.pi, tick, async () => undefined));
});
