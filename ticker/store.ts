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
import {
	ClaimResult,
	type ClaimResult as ClaimResultType,
	MAX_EVERY_MS,
	MIN_EVERY_MS,
	PROMPT_MAX,
	TickRow,
	TickRowV1,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { tickerPlugin } from "./plugin.ts";

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

const TickJobRow = obj({ thing: ThingId, tick: TickRowV1 });

const TickerStoreV1 = tickerPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		rows: queries(TickJobRow, { one: obj({ thing: ThingId }), all: obj({}) }),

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

		patch: method(obj({ thing: ThingId, prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRow),

		setEnabled: method(obj({ thing: ThingId, on: bool() }), TickRow),

		fire: method(obj({ thing: ThingId }), TickRow),

		drop: method(obj({ thing: ThingId })),
	},
});

export const TickerStore = evolve(TickerStoreV1, (e) =>
	e
		.result("schedule", TickRow)
		.result("patch", TickRow)
		.result("setEnabled", TickRow)
		.removeMethod("fire")
		.addMethod("claim", obj({ thing: ThingId, slot: EpochMs, by: str() }), ClaimResult),
);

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

const Jobs = evolveTable(JobsV1, (t) => t.add("lastSlot", opt(EpochMs)).add("lastClaim", opt(str())).drop("lastError"));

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

export function narrowTick(row: TickRowV1): TickRow {
	return {
		prompt: row.prompt,
		...(row.everyMs === undefined ? {} : { everyMs: row.everyMs }),
		...(row.at === undefined ? {} : { at: row.at }),
		enabled: row.enabled,
		...(row.nextRun === undefined ? {} : { nextRun: row.nextRun }),
		...(row.lastRun === undefined ? {} : { lastRun: row.lastRun }),
		lastStatus: row.lastStatus === "fired" ? "fired" : "idle",
		runCount: row.runCount,
	};
}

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

export function nextRunOf(
	schedule: { everyMs?: number; at?: EpochMs },
	enabled: boolean,
	now: EpochMs,
): EpochMs | null {
	if (schedule.everyMs !== undefined && schedule.at !== undefined) throw both();
	if (schedule.everyMs === undefined && schedule.at === undefined) throw neither();
	if (schedule.at !== undefined && schedule.at <= now) throw atPast();
	if (!enabled) return null;
	if (schedule.everyMs !== undefined) return (now + schedule.everyMs) as EpochMs;
	return schedule.at!;
}

export function both() {
	return invalid("args", "ticker: give an interval or a one-shot time, not both", {
		message: messages.message("scheduleBoth"),
	});
}

export function neither() {
	return invalid("args", "ticker: give an interval or a one-shot time", {
		message: messages.message("scheduleNone"),
	});
}

export function atPast() {
	return invalid("args", "ticker: the one-shot time is in the past", {
		message: messages.message("atPast"),
	});
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TickerStore, (_params, self) => {
		const jobs = self.table(Jobs);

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
					one: ({ thing }: { thing: ThingId }) => query(Jobs).where((row) => eq(row.thing, thing)),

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

export type ClaimState = TickRow & { readonly lastSlot?: EpochMs; readonly lastClaim?: string };

export function decideClaim(
	state: ClaimState,
	slot: EpochMs,
	by: string,
	now: EpochMs,
): { fired: boolean; why: ClaimResultType["why"]; next: ClaimState } {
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

function statusOf(text: string): TickRow["lastStatus"] {
	return text === "fired" ? "fired" : "idle";
}

function stateOf(row: JobColumns): ClaimState {
	return {
		...tickOf(row),
		...(row.lastSlot === undefined || row.lastSlot === null ? {} : { lastSlot: row.lastSlot }),
		...(row.lastClaim === undefined || row.lastClaim === null ? {} : { lastClaim: row.lastClaim }),
	};
}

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
