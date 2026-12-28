// The ticker store: one row per ticker, keyed by the thing's id. It is the one source the kind's `tick` state derives
// from and every change goes through it. Server code of this plugin only: it checks no caller (the things layer
// admits them).
import {
	bool,
	EpochMs,
	epochNow,
	eq,
	evolve,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { type ClaimResult, ClaimWhy, MAX_EVERY_MS, MIN_EVERY_MS, PROMPT_MAX, TickRow } from "./contract.ts";
import { messages } from "./messages.ts";
import { tickerPlugin } from "./plugin.ts";

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

/** A ticker's row with the thing it belongs to. */
const TickJobRow = obj({ thing: ThingId, tick: TickRow });

/** Version 1 of the store contract, as 0.1.0 shipped it (its `fire` wrote a run without a slot). */
const TickerStoreV1 = tickerPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Ticker `thing`'s job; none while it has none (never after its make's commit). */
		rows: queries(TickJobRow, { one: obj({ thing: ThingId }), all: obj({}) }),
		/** Writes a new ticker's row; refused for a schedule with neither or both of interval and time. */
		schedule: method(
			obj({
				thing: ThingId,
				prompt: Prompt,
				everyMs: opt(Every),
				at: opt(EpochMs),
				enabled: bool(),
			}),
			TickRow,
		),
		/** Changes the prompt or schedule; names only what changes. Answers the new row. */
		patch: method(obj({ thing: ThingId, prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRow),
		/** Switches the ticker on or off. Answers the new row. */
		setEnabled: method(obj({ thing: ThingId, on: bool() }), TickRow),
		/** Writes one fired run and moves the schedule to its next slot. Answers the new row. */
		fire: method(obj({ thing: ThingId }), TickRow),
		/** Drops a ticker's row. Safe to repeat. */
		drop: method(obj({ thing: ThingId })),
	},
});

/**
 * Version 2 of the store contract: `fire` becomes `claim({ thing, slot, by })`, the guarded compare-and-set of one
 * due slot. Nothing stored changes with it.
 */
export const TickerStore = evolve(TickerStoreV1, (e) =>
	e.removeMethod("fire").addMethod("claim", obj({ thing: ThingId, slot: EpochMs, by: str() }), ClaimObj()),
);

/** `ClaimResult`'s schema, for the store contract's declaration. */
function ClaimObj() {
	return obj({ fired: bool(), why: ClaimWhy, row: TickRow });
}

/** Version 1 of the ticker table, as 0.1.0 shipped it. */
const JobsV1 = tickerPlugin.table("jobs", {
	version: 1,
	columns: {
		thing: ThingId,
		prompt: str(),
		everyMs: opt(int()),
		at: opt(EpochMs),
		enabled: bool(),
		nextRun: opt(EpochMs),
		lastRun: opt(EpochMs),
		lastStatus: str(),
		lastError: opt(str()),
		runCount: int(),
	},
	key: ["thing"],
});

/**
 * Version 2: the slot claimed last and by whom, so one slot fires once and a replay gets its tick.
 */
const Jobs = evolveTable(JobsV1, (t) => t.add("lastSlot", opt(EpochMs)).add("lastClaim", opt(str())).drop("lastError"));

/** The columns of `Jobs` (see the table). */
type JobColumns = {
	thing: ThingId;
	prompt: string;
	everyMs?: number;
	at?: EpochMs;
	enabled: boolean;
	nextRun?: EpochMs;
	lastRun?: EpochMs;
	lastStatus: string;
	runCount: number;
	lastSlot?: EpochMs;
	lastClaim?: string;
};

/** A stored row as a `TickRow` (the optional columns made absent, never null). */
function tickOf(row: JobColumns): TickRow {
	return {
		prompt: row.prompt,
		...(row.everyMs === undefined || row.everyMs === null ? {} : { everyMs: row.everyMs }),
		...(row.at === undefined || row.at === null ? {} : { at: row.at }),
		enabled: row.enabled,
		...(row.nextRun === undefined || row.nextRun === null ? {} : { nextRun: row.nextRun }),
		...(row.lastRun === undefined || row.lastRun === null ? {} : { lastRun: row.lastRun }),
		lastStatus: statusOf(row.lastStatus),
		runCount: row.runCount,
	};
}

/**
 * When a ticker that is on runs next after the change made at `now`, or `null` while it is off. Refused for a
 * schedule with neither of interval and time, or with both, and for a one-shot time already gone.
 */
export function nextRunOf(
	schedule: { everyMs?: number; at?: EpochMs },
	enabled: boolean,
	now: EpochMs,
): EpochMs | null {
	// The schedule is checked whether the ticker is on or off: an off ticker needs one too, and a one-shot
	// already gone is refused before it can be switched on later.
	if (schedule.everyMs !== undefined && schedule.at !== undefined) throw both();
	if (schedule.everyMs === undefined && schedule.at === undefined) throw neither();
	if (schedule.at !== undefined && schedule.at <= now) throw atPast();
	if (!enabled) return null;
	if (schedule.everyMs !== undefined) return (now + schedule.everyMs) as EpochMs;
	return schedule.at!;
}

/** The refusal of a make naming both an interval and a one-shot time. */
export function both() {
	return invalid("args", "ticker: give an interval or a one-shot time, not both", {
		message: messages.message("scheduleBoth"),
	});
}

/** The refusal of a make naming neither. */
export function neither() {
	return invalid("args", "ticker: give an interval or a one-shot time", {
		message: messages.message("scheduleNone"),
	});
}

/** The refusal of a one-shot time already gone. */
export function atPast() {
	return invalid("args", "ticker: the one-shot time is in the past", {
		message: messages.message("atPast"),
	});
}

/** Serves `TickerStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TickerStore, (_params, self) => {
		const jobs = self.table(Jobs);
		/** Reads ticker `thing`'s row inside `tx`; refuses a ticker without one. */
		const rowIn = async (tx: Tx, thing: ThingId): Promise<JobColumns> => {
			const row = await tx.get(jobs, { thing });
			if (row === undefined) throw invalid("args", `ticker: no ticker ${thing}`);
			return row;
		};
		const write = (tx: Tx, row: JobColumns): TickRow => {
			tx.put(jobs, row);
			return tickOf(row);
		};
		return {
			rows: self.queries(
				jobs,
				{ map: (row) => ({ thing: row.thing, tick: tickOf(row) }) },
				{
					// The key.
					one: ({ thing }: { thing: ThingId }) => query(Jobs).where((row) => eq(row.thing, thing)),
					// Every ticker.
					all: (_args: Record<never, never>) => query(Jobs),
				},
			),
			schedule: ({ thing, prompt, everyMs, at, enabled }, ctx) =>
				self.tx(async (tx) => {
					const now = epochNow();
					const nextRun = nextRunOf({ everyMs, at }, enabled, now);
					return write(tx, {
						thing,
						prompt,
						...(everyMs === undefined ? {} : { everyMs }),
						...(at === undefined ? {} : { at }),
						enabled,
						...(nextRun === null ? {} : { nextRun }),
						lastStatus: "idle",
						runCount: 0,
					});
				}, ctx),
			patch: ({ thing, prompt, everyMs, at }, ctx) =>
				self.tx(async (tx) => {
					if (everyMs !== undefined && at !== undefined) throw both();
					const row = await rowIn(tx, thing);
					const changed = everyMs !== undefined || at !== undefined;
					const next = changed
						? everyMs !== undefined
							? { everyMs, at: undefined }
							: { everyMs: undefined, at }
						: { everyMs: row.everyMs ?? undefined, at: row.at ?? undefined };
					const now = epochNow();
					const nextRun = changed ? nextRunOf(next, row.enabled, now) : (row.nextRun ?? undefined);
					return write(tx, {
						...row,
						...(prompt === undefined ? {} : { prompt }),
						everyMs: next.everyMs,
						at: next.at,
						nextRun: nextRun ?? undefined,
					});
				}, ctx),
			setEnabled: ({ thing, on }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					const now = epochNow();
					const next = nextRunOf({ everyMs: row.everyMs ?? undefined, at: row.at ?? undefined }, on, now);
					return write(tx, { ...row, enabled: on, nextRun: next ?? undefined });
				}, ctx),
			claim: ({ thing, slot, by }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					const decided = decideClaim(stateOf(row), slot, by, epochNow());
					if (!decided.fired) return { fired: false, why: decided.why, row: tickOf(row) };
					const written = write(tx, rowOf(decided.next, thing));
					return { fired: true, why: decided.why, row: written };
				}, ctx),
			drop: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(jobs, { thing });
					return null;
				}, ctx),
		};
	});
}

/** A ticker's row with the two bookkeeping columns the store keeps for claims. */
export type ClaimState = TickRow & { readonly lastSlot?: EpochMs; readonly lastClaim?: string };

/**
 * What a claim of `slot` by `by` at `now` decides: the outcome and the row after it. One slot fires once; a replay
 * by the caller that claimed it gets its tick again, any other caller gets none. A ticker that is off, not due, or
 * whose schedule moved on fires nothing and keeps its run count.
 */
export function decideClaim(
	state: ClaimState,
	slot: EpochMs,
	by: string,
	now: EpochMs,
): { fired: boolean; why: ClaimResult["why"]; next: ClaimState } {
	if (state.lastSlot === slot) {
		const mine = state.lastClaim === by;
		return { fired: mine, why: mine ? "replay" : "taken", next: state };
	}
	if (!state.enabled || state.nextRun === undefined) return { fired: false, why: "off", next: state };
	if (state.nextRun !== slot) return { fired: false, why: "stale", next: state };
	if (state.nextRun > now) return { fired: false, why: "notDue", next: state };
	const interval = state.everyMs !== undefined;
	const { nextRun: _spent, ...rest } = state;
	const next: ClaimState = {
		...rest,
		lastRun: now,
		lastStatus: "fired",
		runCount: state.runCount + 1,
		lastSlot: slot,
		lastClaim: by,
		...(interval ? { nextRun: (now + state.everyMs!) as EpochMs } : {}),
		enabled: interval ? state.enabled : false,
	};
	return { fired: true, why: "fired", next };
}

/** The status column's text as the two values the kind knows. */
function statusOf(text: string): TickRow["lastStatus"] {
	return text === "fired" ? "fired" : "idle";
}

/** A stored row as a `ClaimState`. */
function stateOf(row: JobColumns): ClaimState {
	return {
		...tickOf(row),
		...(row.lastSlot === undefined || row.lastSlot === null ? {} : { lastSlot: row.lastSlot }),
		...(row.lastClaim === undefined || row.lastClaim === null ? {} : { lastClaim: row.lastClaim }),
	};
}

/** A `ClaimState` back as a stored row. */
function rowOf(state: ClaimState, thing: ThingId): JobColumns {
	const { lastSlot, lastClaim, ...tick } = state;
	return {
		thing,
		prompt: tick.prompt,
		...(tick.everyMs === undefined ? {} : { everyMs: tick.everyMs }),
		...(tick.at === undefined ? {} : { at: tick.at }),
		enabled: tick.enabled,
		...(tick.nextRun === undefined ? {} : { nextRun: tick.nextRun }),
		...(tick.lastRun === undefined ? {} : { lastRun: tick.lastRun }),
		lastStatus: tick.lastStatus,
		runCount: tick.runCount,
		...(lastSlot === undefined ? {} : { lastSlot }),
		...(lastClaim === undefined ? {} : { lastClaim }),
	};
}
