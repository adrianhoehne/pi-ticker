import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, epochNow } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MIN_EVERY_MS } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

// The test server's Pi Roam API resolves a built-in contract (`/v1/sessions`, imported by the nudge's scheduler)
// to the checkout's own copy; with the plugin inside that checkout, the build fence reads it as inside the
// plugin's root and refuses. A copy beside the repo loads exactly as an installed plugin does.
let copy: string;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	copy = await mkdtemp(join(tmpdir(), "nudge-tools-"));
	await cp(ROOT.replace(/\/+$/, ""), join(copy, "nudge"), { recursive: true });
	t = await testServer({ plugins: [`${join(copy, "nudge")}/`, TEST_MODEL_PROVIDER] }, context);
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

function script(code: string) {
	return [
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	];
}

function answerIn(text: string | undefined): Record<string, unknown> {
	assert.ok(text !== undefined, "a result came back");
	return JSON.parse(text.slice(text.indexOf("{")));
}

it("makes, shows, updates and switches a nudge from a script", async () => {
	h.respond(
		script(
			'const { nudge } = await tools.nudge__nudge__make({ name: "Watch", prompt: "check", everyMs: 60000 }); ' +
				"const made = await tools.nudge__nudge__show({ nudge }); " +
				'await tools.nudge__nudge__update({ nudge, prompt: "check again" }); ' +
				"const on = await tools.nudge__nudge__set_enabled({ nudge, on: false }); " +
				"return { nudge, made, on };",
		),
	);
	assert.equal((await h.ask("Make a nudge.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as {
		made: { prompt: string; everyMs: number; enabled: boolean };
		on: { enabled: boolean; nextRun?: number };
	};
	assert.equal(answer.made.prompt, "check");
	assert.equal(answer.made.everyMs, MIN_EVERY_MS);
	assert.equal(answer.made.enabled, true);
	assert.equal(answer.on.enabled, false);
	assert.equal(answer.on.nextRun, undefined, "off clears the next run");
});

it("makes a one-shot nudge at a time in the future", async () => {
	const at = (epochNow() + 10 * MIN_EVERY_MS) as EpochMs;
	h.respond(
		script(
			`const { nudge } = await tools.nudge__nudge__make({ name: "Once", prompt: "ping", at: ${at} }); return { nudge };`,
		),
	);
	assert.equal((await h.ask("Make a one-shot nudge.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as { nudge: string };
	assert.ok(answer.nudge, "the nudge was made");
});

it("shows the nudge's row back", async () => {
	h.respond(
		script(
			'const { nudge } = await tools.nudge__nudge__make({ name: "Read me", prompt: "look", everyMs: 60000 }); ' +
				"const row = await tools.nudge__nudge__show({ nudge }); " +
				"return { row };",
		),
	);
	assert.equal((await h.ask("Make and read a nudge.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as { row: { prompt: string; enabled: boolean } };
	assert.equal(answer.row.prompt, "look");
	assert.equal(answer.row.enabled, true);
});
