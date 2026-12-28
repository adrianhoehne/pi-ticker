import assert from "node:assert/strict";
import { it } from "node:test";
import { messages } from "../messages.ts";

it("names the ticker wait card's words in both languages", () => {
	assert.equal(messages("cardWaited"), "Waited for ticker");
	assert.equal(messages("cardWaiting"), "Waiting for ticker");
	assert.equal(messages("cardWaitedTimes", 1, "first"), "Waited for ticker");
	assert.equal(messages("cardWaitedTimes", 2, "later"), "waited for ticker 2 times");
	const de = messages.translations.find((catalog) => catalog.locale === "de")?.messages as Record<string, unknown>;
	const times = de.cardWaitedTimes as (count: number, place: "first" | "later") => string;
	assert.equal(de.cardWaited, "Auf Ticker gewartet");
	assert.equal(de.cardWaiting, "Wartet auf Ticker");
	assert.equal(times(1, "first"), "Auf Ticker gewartet");
	assert.equal(times(3, "later"), "auf Ticker 3× gewartet");
});
