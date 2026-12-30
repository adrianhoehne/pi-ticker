import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { epochNow } from "@earendil-works/pi-roam/v1";
import type { NudgeRow } from "../contract.ts";
import { NudgeScheduler, POLL_MS, SCHEDULER_BY } from "../scheduler.ts";

type Row = { readonly thing: string; readonly nudge: NudgeRow };

const DUE = (epochNow() - 500) as EpochMs;
const FUTURE = (epochNow() + 60_000) as EpochMs;

/** A row's shape the scheduler reads; `over` replaces fields. */
function row(thing: string, over: Partial<NudgeRow> = {}): Row {
	return {
		thing,
		nudge: {
			prompt: "check",
			session: "some-session",
			everyMs: 60_000,
			enabled: true,
			nextRun: DUE,
			lastStatus: "idle",
			runCount: 0,
			...over,
		},
	};
}

type Sent = { readonly session: string; readonly text: string; readonly requestId: string };

/** The scheduler's world: rows from a list, a `fire`/`markFailed` recording, sends recorded. */
function world(rows: readonly Row[], opts: { fired?: boolean; sendError?: Error } = {}) {
	const sent: Sent[] = [];
	const marked: { thing: string; slot: EpochMs; error: string }[] = [];
	const fires: { thing: string; slot: EpochMs; by: string }[] = [];
	const store = {
		rows: { all: { page: async () => ({ items: rows }) } },
		fire: async ({ thing, slot, by }: { thing: never; slot: EpochMs; by: string }) => {
			fires.push({ thing, slot, by });
			const found = rows.find((r) => r.thing === thing);
			return { fired: opts.fired ?? true, why: "fired" as const, row: found?.nudge };
		},
		markFailed: async (args: { thing: never; slot: EpochMs; error: string }) => {
			marked.push({ thing: args.thing, slot: args.slot, error: args.error });
			return null;
		},
	};
	const host = {
		root: async (run: (root: unknown) => Promise<unknown>) => {
			const root = {
				get: async (_contract: unknown, params: { session: SessionId }) => ({
					send: async (input: { text: string; requestId: string }) => {
						if (opts.sendError !== undefined) throw opts.sendError;
						sent.push({ session: params.session as string, text: input.text, requestId: input.requestId });
						return null;
					},
				}),
			};
			return run(root);
		},
	};
	return { scheduler: new NudgeScheduler(store as never, () => host as never), sent, marked, fires };
}

it("skips rows that are off, not scheduled or not due yet", async () => {
	const w = world([row("off", { enabled: false, nextRun: undefined }), row("future", { nextRun: FUTURE })]);
	await w.scheduler.tick();
	assert.deepEqual(w.fires, [], "nothing due, nothing claimed");
	assert.deepEqual(w.sent, []);
});

it("claims a due row under its own name and sends the prompt", async () => {
	const w = world([row("due")]);
	await w.scheduler.tick();
	assert.deepEqual(w.fires, [{ thing: "due", slot: DUE, by: SCHEDULER_BY }]);
	assert.deepEqual(w.sent, [{ session: "some-session", text: "check", requestId: `nudge:due:${DUE}` }]);
	assert.deepEqual(w.marked, []);
});

it("does not send when the claim says no", async () => {
	const w = world([row("taken")], { fired: false });
	await w.scheduler.tick();
	assert.equal(w.fires.length, 1, "the slot was claimed");
	assert.deepEqual(w.sent, [], "an unclaimed slot sends nothing");
});

it("marks the row failed when the send throws", async () => {
	const w = world([row("bad")], { sendError: new Error("gone") });
	await w.scheduler.tick();
	assert.equal(w.sent.length, 0);
	assert.deepEqual(w.marked, [{ thing: "bad", slot: DUE, error: "Error: gone" }]);
});

it("starts one timer and stops it on close", () => {
	const w = world([]);
	w.scheduler.start();
	w.scheduler.start(); // a second start is a no-op while one runs
	w.scheduler.close();
	w.scheduler.close(); // closing twice is safe; a closed scheduler starts none
	w.scheduler.start();
	assert.equal(POLL_MS, 5_000);
});

it("the running timer ticks and survives a throwing pass", async () => {
	// One real interval period: the timer's own callback runs `tick` (empty rows) without throwing.
	const w = world([]);
	w.scheduler.start();
	await new Promise((resolve) => setTimeout(resolve, POLL_MS + 500));
	w.scheduler.close();

	// A pass whose store read throws is reported, not fatal: the next pass still runs.
	let boom = true;
	const throwing = new NudgeScheduler(
		{
			rows: {
				all: {
					page: async () => {
						if (boom) {
							boom = false;
							throw new Error("store down");
						}
						return { items: [] };
					},
				},
			},
			fire: async () => ({ fired: false, why: "off" as const, row: row("due").nudge }),
			markFailed: async () => null,
		} as never,
		() => ({ root: async (run: (r: unknown) => Promise<unknown>) => run({}) }) as never,
	);
	throwing.start();
	await new Promise((resolve) => setTimeout(resolve, POLL_MS * 2 + 1_000));
	throwing.close();
});
