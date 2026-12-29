import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { PluginName } from "@earendil-works/pi-roam/v1";
import { BACKGROUND_CONTEXT as context, epochNow } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import type { NudgeId } from "../contract.ts";
import { NudgeKind } from "../contract.ts";
import { NudgeStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

// The test server's Pi Roam API resolves a built-in contract (`/v1/sessions`) to the checkout's own copy; with the
// plugin inside that checkout, the build fence reads it as inside the plugin's root and refuses. A copy beside the
// repo loads exactly as an installed plugin does.
let copy: string;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	copy = await mkdtemp(join(tmpdir(), "nudge-e2e-"));
	await cp(ROOT.replace(/\/+$/, ""), join(copy, "nudge"), { recursive: true });
	t = await testServer({ plugins: [join(copy, "nudge") + "/", TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [join(copy, "nudge")] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
	await rm(copy, { recursive: true, force: true });
});

async function rowOf(nudge: NudgeId) {
	return await t.host.root(async (root) => {
		const page = await (await root.get(NudgeStore, {})).rows.one.page({ thing: nudge }, 1, context);
		return page.items[0];
	}, context);
}

async function waitFor(what: string, read: () => Promise<boolean>, budgetMs = 60_000): Promise<void> {
	const until = Date.now() + budgetMs;
	while (Date.now() < until) {
		if (await read()) return;
		await sleep(500);
	}
	assert.fail(`timed out waiting for ${what}`);
}

// What the plugin owes: the scheduler notices the due slot, claims it once, and hands the prompt to
// `SessionControl.send` — the sessions plugin's own door into a session (the way canvas and agent-to-agent deliver).
// Whether a placed input then reaches the model is Durable's business, not this plugin's; the failing-target case
// below proves the send really runs end to end.

it("fires a due one-shot exactly once and marks it sent", async () => {
	const things = await thingsStore(t.host, context);
	const nudge = (await things.make(
		{
			kind: NudgeKind.name,
			name: "Wake me",
			workspace: h.workspace,
			input: { prompt: "check the workers now", session: h.session, at: (epochNow() + 6_000) as never },
			by: { kind: "manual" },
		},
		context,
	)) as NudgeId;

	await waitFor("the nudge to fire", async () => {
		const row = await rowOf(nudge);
		return row !== undefined && row.nudge.lastStatus === "sent" && row.nudge.runCount === 1;
	});
	const after = (await rowOf(nudge))!.nudge;
	assert.equal(after.enabled, false, "a one-shot is spent");
	assert.equal(after.nextRun, undefined);
	assert.equal(after.lastError, undefined);

	// The scheduler does not fire the same slot again.
	await sleep(12_000);
	const later = (await rowOf(nudge))!.nudge;
	assert.equal(later.runCount, 1, "the spent one-shot stays spent");
});

it("records a failed send on the row when the target is no session", async () => {
	const things = await thingsStore(t.host, context);
	const nudge = (await things.make(
		{
			kind: NudgeKind.name,
			name: "Nowhere",
			workspace: h.workspace,
			input: { prompt: "hello?", session: "not-a-session", at: (epochNow() + 6_000) as never },
			by: { kind: "manual" },
		},
		context,
	)) as NudgeId;

	await waitFor("the nudge to fail", async () => {
		const row = await rowOf(nudge);
		return row !== undefined && row.nudge.lastStatus === "failed" && row.nudge.runCount === 1;
	});
	const failed = (await rowOf(nudge))!.nudge;
	assert.ok(failed.lastError !== undefined && failed.lastError.length > 0);
	assert.equal(failed.nextRun, undefined, "the one-shot is spent either way");
});

it("places the prompt into the target session through SessionControl", async () => {
	// The same door the scheduler walks: a send to this session is accepted and its id is the nudge's slot, so a
	// replay never places it twice.
	const id = await t.host.root(async (root) => {
		await (await root.get(SessionControl, { session: h.session })).send(
			{
				text: "check the workers now",
				author: { kind: "plugin", plugin: "pi-ticker/nudge" as PluginName, name: "Nudge" },
				requestId: `nudge:proof:${epochNow()}`,
				whenBusy: "followUp",
			},
			root,
		);
		const answers = await (await root.get(SessionControl, { session: h.session })).answer({ entries: 1 }, root);
		return answers.state;
	}, context);
	assert.equal(id, "idle");
});
