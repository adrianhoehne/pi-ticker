import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, epochNow, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { MIN_EVERY_MS, type NudgeId, NudgeKind } from "../contract.ts";
import { nudgePlugin } from "../plugin.ts";
import nudgeServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MINUTE = MIN_EVERY_MS;

let k: KindServer<typeof NudgeKind>;
beforeEach(async () => {
	k = await kindServer({ name: nudgePlugin.name, root: ROOT, server: nudgeServer }, NudgeKind, context);
});
afterEach(() => k.close());

function inMs(ms: number): EpochMs {
	return (epochNow() + ms) as EpochMs;
}

async function nudgeFor(input: Record<string, unknown>, where = k.pi): Promise<NudgeId> {
	return await k.thingIn(where, "Nudge", { prompt: "check", ...input });
}

it("writes the nudge's row on make and derives its state from it", async () => {
	const ann = await k.person("Ann");
	const nudge = await nudgeFor({ everyMs: MINUTE, session: "some-session" });
	await k.role(k.pi, nudge, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, nudge, async (ref, ctx) => {
		await until(
			ref.nudge!,
			(row) =>
				row !== undefined &&
				row.prompt === "check" &&
				row.session === "some-session" &&
				row.everyMs === MINUTE &&
				row.enabled &&
				row.lastStatus === "idle" &&
				row.nextRun !== undefined &&
				row.nextRun > epochNow(),
			within("the nudge's row", ctx),
		);
	});
});

it("targets the workspace itself when no session is named", async () => {
	const ann = await k.person("Ann");
	const nudge = await nudgeFor({ everyMs: MINUTE });
	await k.role(k.pi, nudge, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, nudge, async (ref, ctx) => {
		await until(ref.nudge!, (row) => row !== undefined && row.session === k.pi, within("the target", ctx));
	});
});

it("writes no next run for a nudge made off", async () => {
	const ann = await k.person("Ann");
	const nudge = await nudgeFor({ everyMs: MINUTE, enabled: false });
	await k.role(k.pi, nudge, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, nudge, async (ref, ctx) => {
		await until(
			ref.nudge!,
			(row) => row !== undefined && !row.enabled && row.nextRun === undefined,
			within("an off nudge", ctx),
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
	const nudge = await nudgeFor({ everyMs: MINUTE });
	await k.role(k.pi, nudge, { kind: "person", person: ann.person }, "participant");
	const at = inMs(3 * MINUTE);
	await k.holding(ann, k.pi, nudge, async (ref, ctx) => {
		const row = await ref.update!({ at }, ctx);
		assert.equal(row.at, at);
		assert.equal(row.everyMs, undefined, "the interval gives way to the one-shot");
		assert.equal(row.nextRun, at);
		assert.equal(row.prompt, "check", "the prompt stays when not named");
	});
});

it("clears the next run when switched off, and recomputes it when switched on", async () => {
	const ann = await k.person("Ann");
	const nudge = await nudgeFor({ everyMs: MINUTE });
	await k.role(k.pi, nudge, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, nudge, async (ref, ctx) => {
		const off = await ref.setEnabled!({ on: false }, ctx);
		assert.equal(off.enabled, false);
		assert.equal(off.nextRun, undefined);
		const on = await ref.setEnabled!({ on: true }, ctx);
		assert.equal(on.enabled, true);
		assert.ok(on.nextRun !== undefined && on.nextRun > epochNow());
	});
});
