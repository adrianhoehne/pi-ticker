// The ticker's pane in a page of a real browser on a real Pi (`componentPage`): it draws the ticker's config and
// status; the switch, the prompt field and Save show with Write; a refused Save says why on the error line.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { TickKind, TickView } from "../contract.ts";

const MINUTE = 60_000;

it("shows config and status, and takes the edit controls away from a Viewer", async () => {
	const page = await componentPage({ as: "participant" });
	const tick = await page.make(TickKind, {
		name: "Watch",
		input: { prompt: "check", everyMs: MINUTE },
	});
	page.show(tick, TickView);
	await page.screen.findByText("60000");
	assert.match(document.querySelector("[data-tick-status]")?.textContent ?? "", /idle/);
	assert.match(document.querySelector("[data-tick-runs]")?.textContent ?? "", /0/);
	assert.ok(page.screen.queryByRole("button", { name: "Save" }) !== null, "Save with Write");
	await page.setRole("viewer");
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Save" }) === null));
	await page.screen.findByText("60000");
});

it("says why Save was refused, on the kit's error line", async () => {
	const page = await componentPage({ as: "participant" });
	const tick = await page.make(TickKind, {
		name: "Watch",
		input: { prompt: "check", everyMs: MINUTE },
	});
	page.show(tick, TickView);
	const button = await page.screen.findByRole("button", { name: "Save" });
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
