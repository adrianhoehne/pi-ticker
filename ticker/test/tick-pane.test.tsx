// The ticker's pane in a page of a real browser on a real Pi (`componentPage`): it draws the ticker's config and
// status in local time, saves the prompt and the schedule, switches the ticker, takes the edit controls away from a
// Viewer, and says why a refused save failed. The make form holds Make until the fields are valid.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { TickKind, TickView } from "../contract.ts";
import { formatLocal } from "../time.ts";
import { TickMake } from "../web.tsx";

const MINUTE = 60_000;

it("shows config and status in local time, and takes the edit controls away from a Viewer", async () => {
	const page = await componentPage({ as: "participant" });
	const at = Date.parse("2027-01-15T12:00:00Z"); // a future moment, whatever the zone
	const tick = await page.make(TickKind, {
		name: "Watch",
		input: { prompt: "check", at },
	});
	page.show(tick, TickView);
	await page.screen.findByText(formatLocal(at));
	assert.match(document.querySelector("[data-tick-status]")?.textContent ?? "", /idle/);
	assert.match(document.querySelector("[data-tick-runs]")?.textContent ?? "", /0/);
	assert.ok(page.screen.queryByRole("button", { name: "Save" }) !== null, "Save with Write");
	await page.setRole("viewer");
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Save" }) === null));
	await page.screen.findByText(formatLocal(at));
});

it("saves the prompt and the interval as server calls, and switches the ticker", async () => {
	const page = await componentPage({ as: "participant" });
	const tick = await page.make(TickKind, {
		name: "Watch",
		input: { prompt: "check", everyMs: MINUTE },
	});
	page.show(tick, TickView);
	await page.screen.findByRole("button", { name: "Save" });
	const prompt = document.querySelector<HTMLInputElement>("input[data-tick-prompt]");
	assert.ok(prompt !== null, "the prompt field");
	await page.user.clear(prompt);
	await page.user.type(prompt, "check again");
	const every = document.querySelector<HTMLInputElement>("input[data-tick-every]");
	assert.ok(every !== null, "the interval field");
	await page.user.clear(every);
	await page.user.type(every, "15");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await waitFor(() => {
		const calls = page.calls.log.filter((call) => call.method === "update");
		assert.equal(calls.length, 1, "one update call");
		assert.deepEqual(calls[0]?.args[0], { prompt: "check again", everyMs: 15 * MINUTE });
	});
	const toggle = await page.screen.findByRole("switch");
	await page.user.click(toggle);
	await waitFor(() => {
		const calls = page.calls.log.filter((call) => call.method === "setEnabled");
		assert.equal(calls.length, 1, "one switch call");
		assert.deepEqual(calls[0]?.args[0], { on: false });
	});
});

it("says why Save was refused, on the kit's error line", async () => {
	const page = await componentPage({ as: "participant" });
	const tick = await page.make(TickKind, {
		name: "Watch",
		input: { prompt: "check", everyMs: MINUTE },
	});
	page.show(tick, TickView);
	const button = await page.screen.findByRole("button", { name: "Save" });
	const prompt = document.querySelector<HTMLInputElement>("input[data-tick-prompt]");
	assert.ok(prompt !== null);
	await page.user.type(prompt, "!");
	page.calls.refuse(TickKind, "update", new Error("The schedule is taken."));
	await page.user.click(button);
	await waitFor(() =>
		assert.match(
			document.querySelector("[data-error-line]")?.textContent ?? "",
			/The schedule is taken\./,
			"its words",
		),
	);
});

it("holds Make on the make form until the fields are valid", async () => {
	const page = await componentPage({ as: "participant" });
	let state: { kind: string; input?: Record<string, unknown>; line?: string } = { kind: "missing" };
	page.render(
		<TickMake
			workspace={page.team}
			blocked={false}
			onState={(next) => {
				state = next as typeof state;
			}}
		/>,
	);
	await page.loaded();
	// Empty: missing prompt.
	assert.equal(state.kind, "missing");
	const prompt = document.querySelector<HTMLInputElement>("input[data-tick-make-prompt]");
	const every = document.querySelector<HTMLInputElement>("input[data-tick-make-every]");
	const at = document.querySelector<HTMLInputElement>("input[data-tick-make-at]");
	assert.ok(prompt && every && at, "the three fields");
	await page.user.type(prompt!, "check");
	// Prompt given, no schedule yet: missing schedule.
	await waitFor(() => assert.match(String(state.line ?? ""), /interval|one-shot/i));
	// A fraction of a minute is refused: whole minutes only.
	await page.user.type(every!, "1.5");
	await waitFor(() => assert.match(String(state.line ?? ""), /whole minutes/i));
	await page.user.clear(every!);
	await page.user.type(every!, "15");
	await waitFor(() => {
		assert.equal(state.kind, "ready");
		assert.deepEqual(state.input, { prompt: "check", everyMs: 15 * MINUTE });
	});
	// A time that is no time is refused with its own line, not "in the past".
	await page.user.clear(every!);
	await page.user.type(at!, "morgen");
	await waitFor(() => assert.match(String(state.line ?? ""), /valid time/i));
});
