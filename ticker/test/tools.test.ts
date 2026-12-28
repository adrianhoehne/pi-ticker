// The ticker kind's agent tools through a real worker and a scripted model (`testHarness`): a script makes, shows,
// updates and switches a ticker; `wait` on an off ticker answers `due: false` at once; `wait` on a ticker due shortly
// parks the call and wakes with `due: true`, the run written and the schedule moved.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MINUTE = 60_000;

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	// The test model provider gives the agent its faux model; the harness's worker loads the ticker's worker facet.
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	// The server closes also when the harness's close throws (that failure still fails the case).
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** A script's codemode call and the model's closing words. */
function script(code: string) {
	return [
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	];
}

/** The JSON object the script's result carries (its value, after the text around it). */
function answerIn(text: string | undefined): Record<string, unknown> {
	assert.ok(text !== undefined, "a result came back");
	return JSON.parse(text.slice(text.indexOf("{")));
}

it("makes, shows, updates and switches a ticker from a script", async () => {
	h.respond(
		script(
			'const { tick } = await tools.ticker__tick__make({ name: "Watch", prompt: "check", everyMs: 60000 }); ' +
				"const made = await tools.ticker__tick__show({ tick }); " +
				'await tools.ticker__tick__update({ tick, prompt: "check again" }); ' +
				"const on = await tools.ticker__tick__set_enabled({ tick, on: false }); " +
				"return { tick, made, on };",
		),
	);
	assert.equal((await h.ask("Make a ticker.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as {
		made: { prompt: string; everyMs: number; enabled: boolean };
		on: { enabled: boolean; nextRun?: number };
	};
	assert.equal(answer.made.prompt, "check");
	assert.equal(answer.made.everyMs, MINUTE);
	assert.equal(answer.made.enabled, true);
	assert.equal(answer.on.enabled, false);
	assert.equal(answer.on.nextRun, undefined, "off clears the next run");
});

it("answers due: false at once when the ticker is off", async () => {
	h.respond(
		script(
			'const { tick } = await tools.ticker__tick__make({ name: "Off", prompt: "check", everyMs: 60000, enabled: false }); ' +
				"const waited = await tools.ticker__tick__wait({ tick }); " +
				"return { due: waited.due, runCount: waited.row.runCount };",
		),
	);
	assert.equal((await h.ask("Wait for the off ticker.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as { due: boolean; runCount: number };
	assert.equal(answer.due, false);
	assert.equal(answer.runCount, 0);
});

it("parks the wait until the ticker is due, then answers due: true with the run written", async () => {
	const at = Date.now() + 1200;
	h.respond(
		script(
			`const { tick } = await tools.ticker__tick__make({ name: "Soon", prompt: "check", at: ${at} }); ` +
				"const waited = await tools.ticker__tick__wait({ tick }); " +
				"return { due: waited.due, runCount: waited.row.runCount, enabled: waited.row.enabled, status: waited.row.lastStatus };",
		),
	);
	assert.equal((await h.ask("Wait for the soon ticker.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as {
		due: boolean;
		runCount: number;
		enabled: boolean;
		status: string;
	};
	assert.equal(answer.due, true, "woke when due");
	assert.equal(answer.runCount, 1, "the run was written");
	assert.equal(answer.enabled, false, "a one-shot is spent");
	assert.equal(answer.status, "fired");
});

it("lets only one of two waits on the same slot fire", async () => {
	const at = Date.now() + 900;
	h.respond(
		script(
			`const { tick } = await tools.ticker__tick__make({ name: "Twice", prompt: "check", at: ${at} }); ` +
				"const [a, b] = await Promise.all([tools.ticker__tick__wait({ tick }), tools.ticker__tick__wait({ tick })]); " +
				"return { a: a.due, b: b.due, runCount: a.row.runCount }; ",
		),
	);
	assert.equal((await h.ask("Wait twice for the soon ticker.", context)).status, "done");
	const answer = answerIn(h.results()[0]?.text) as { a: boolean; b: boolean; runCount: number };
	assert.equal([answer.a, answer.b].filter(Boolean).length, 1, "exactly one wait got the tick");
	assert.equal(answer.runCount, 1, "one run was written");
});

it("refuses wait before it parks when the agents may only read the ticker", async () => {
	h.respond(
		script(
			'const { tick } = await tools.ticker__tick__make({ name: "ReadOnly", prompt: "check", everyMs: 60000 }); ' +
				"return { tick };",
		),
	);
	assert.equal((await h.ask("Make a ticker.", context)).status, "done");
	const tick = answerIn(h.results()[0]?.text).tick as string;
	// The agents of the session get Viewer on the ticker: wait writes (it counts a run), so it must refuse at once.
	const things = await thingsStore(t.host, context);
	await things.setRole(
		{
			workspace: h.workspace,
			thing: tick as never,
			party: { kind: "agent", session: sessionOf(h.workspace) },
			role: "viewer",
			source: { kind: "manual" as const },
			by: { kind: "manual" as const },
		},
		context,
	);
	h.respond(script(`return await tools.ticker__tick__wait({ tick: "${tick}" });`));
	assert.equal((await h.ask("Wait for the ticker.", context)).status, "done");
	const refusedText = h
		.results()
		.map((result) => result.text)
		.join("\n");
	assert.match(refusedText, /write/i, "the refusal names the tick it needs");
});
