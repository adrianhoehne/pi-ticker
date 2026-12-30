import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, epochNow } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import type { NudgeId } from "../contract.ts";
import { NudgeKind } from "../contract.ts";
import { nudgePlugin } from "../plugin.ts";
import { SCHEDULER_BY } from "../scheduler.ts";
import nudgeServer from "../server.ts";
import { NudgeStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof NudgeKind>;
beforeEach(async () => {
	k = await kindServer({ name: nudgePlugin.name, root: ROOT, server: nudgeServer }, NudgeKind, context);
});
afterEach(() => k.close());

type Store = Awaited<ReturnType<Parameters<Parameters<typeof k.host.root>[0]>[0] extends never ? never : never>>;

it("fire claims a due one-shot once; markFailed guards its slot and state", async () => {
	const at = (epochNow() + 800) as EpochMs;
	const thing = (await k.thingIn(k.pi, "N", { prompt: "x", session: "s", at })) as NudgeId;
	await k.host.root(async (root) => {
		const s = await root.get(NudgeStore, {});
		const rowOf = async () => (await s.rows.one.page({ thing }, 1, context)).items[0]!.nudge;

		// Not due yet: the claim refuses, and a failure for that slot changes nothing.
		const early = await s.fire({ thing, slot: at, by: SCHEDULER_BY }, context);
		assert.equal(early.fired, false);
		await s.markFailed({ thing, slot: at, error: "too early" }, context);
		assert.equal((await rowOf()).lastStatus, "idle");

		// Due now: the claim fires once and marks the row sent.
		await sleep(1_000);
		const fired = await s.fire({ thing, slot: at, by: SCHEDULER_BY }, context);
		assert.equal(fired.fired, true);
		assert.equal((await rowOf()).lastStatus, "sent");

		// A failure for another slot leaves it; the right one lands on it; a second does not repeat.
		await s.markFailed({ thing, slot: (at - 1) as EpochMs, error: "wrong" }, context);
		assert.equal((await rowOf()).lastStatus, "sent");
		await s.markFailed({ thing, slot: at, error: "the real one" }, context);
		const failed = await rowOf();
		assert.equal(failed.lastStatus, "failed");
		assert.equal(failed.lastError, "the real one");
		await s.markFailed({ thing, slot: at, error: "again" }, context);
		assert.equal((await rowOf()).lastError, "the real one");

		// The same claimant's slot replays (the send behind it is idempotent by request id); the spent
		// one-shot is off, so a fresh pass never claims it again.
		const replay = await s.fire({ thing, slot: at, by: SCHEDULER_BY }, context);
		assert.equal(replay.why, "replay");
		const after = await rowOf();
		assert.equal(after.enabled, false, "the one-shot stays spent");
	}, context);
});

it("drop removes the row", async () => {
	const thing = (await k.thingIn(k.pi, "N", { prompt: "x", session: "s", everyMs: 60_000 })) as NudgeId;
	await k.host.root(async (root) => {
		const s = await root.get(NudgeStore, {});
		await s.drop({ thing }, context);
		assert.equal((await s.rows.one.page({ thing }, 1, context)).items.length, 0);
	}, context);
});
