// The ticker store: one row per ticker, keyed by the thing's id. It is the one source the clock reads and every
// write goes through it; the kind's `tick` state derives from the row. Server code of this plugin only: it checks no
// caller (the things layer admits them).
import {
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { MAX_EVERY_MS, MIN_EVERY_MS, PROMPT_MAX, TickRow, TickStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { tickerPlugin } from "./plugin.ts";

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });
const Status = TickStatus;

/** A ticker's row with the thing it belongs to. */
const TickJobRow = obj({ thing: ThingId, tick: TickRow });

/** Every ticker's row, its named queries and every write. */
export const TickerStore = tickerPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Ticker `thing`'s job; none while it has none (never after its make's commit). */
		rows: queries(TickJobRow, { one: obj({ thing: ThingId }), all: obj({}) }),
		/** Writes a new ticker's row; refused for a schedule with neither or both of interval and time. */
		schedule: method(
			obj({
				thing: ThingId,
				target: SessionId,
				prompt: Prompt,
				everyMs: opt(Every),
				at: opt(EpochMs),
				enabled: bool(),
			}),
			TickRow,
		),
		/** Changes the target, prompt or schedule; names only what changes. Answers the new row. */
		patch: method(
			obj({
				thing: ThingId,
				target: opt(SessionId),
				prompt: opt(Prompt),
				everyMs: opt(Every),
				at: opt(EpochMs),
			}),
			TickRow,
		),
		/** Switches the ticker on or off. Answers the new row. */
		setEnabled: method(obj({ thing: ThingId, on: bool() }), TickRow),
		/** Writes one run's outcome; `nextRun` is always written (absent clears it), `lastRun` and `enabled` only when given. */
		record: method(
			obj({
				thing: ThingId,
				status: Status,
				error: opt(str()),
				lastRun: opt(EpochMs),
				nextRun: opt(EpochMs),
				enabled: opt(bool()),
				countRun: bool(),
			}),
			TickRow,
		),
		/** Drops a ticker's row. Safe to repeat. */
		drop: method(obj({ thing: ThingId })),
	},
});

/** One row per ticker. */
const Jobs = tickerPlugin.table("jobs", {
	version: 1,
	columns: {
		thing: ThingId,
		target: SessionId,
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

/** The columns of `Jobs` (see the table). */
type JobColumns = {
	thing: ThingId;
	target: SessionId;
	prompt: string;
	everyMs?: number;
	at?: EpochMs;
	enabled: boolean;
	nextRun?: EpochMs;
	lastRun?: EpochMs;
	lastStatus: string;
	lastError?: string;
	runCount: number;
};

/** A stored row as a `TickRow` (the optional columns made absent, never null). */
function tickOf(row: JobColumns): TickRow {
	return {
		target: row.target,
		prompt: row.prompt,
		...(row.everyMs === undefined || row.everyMs === null ? {} : { everyMs: row.everyMs }),
		...(row.at === undefined || row.at === null ? {} : { at: row.at }),
		enabled: row.enabled,
		...(row.nextRun === undefined || row.nextRun === null ? {} : { nextRun: row.nextRun }),
		...(row.lastRun === undefined || row.lastRun === null ? {} : { lastRun: row.lastRun }),
		lastStatus: row.lastStatus as TickRow["lastStatus"],
		...(row.lastError === undefined || row.lastError === null ? {} : { lastError: row.lastError }),
		runCount: row.runCount,
	};
}

/** When a ticker that is on runs next after the change made at `now`, or `null` while it is off. */
function nextRunOf(schedule: { everyMs?: number; at?: EpochMs }, enabled: boolean, now: EpochMs): EpochMs | null {
	if (!enabled) return null;
	if (schedule.everyMs !== undefined) return (now + schedule.everyMs) as EpochMs;
	if (schedule.at !== undefined) {
		if (schedule.at <= now) throw atPast();
		return schedule.at;
	}
	throw invalid("args", "ticker: the ticker has neither an interval nor a one-shot time", {
		message: messages.message("scheduleNone"),
	});
}

/** The refusal of a one-shot time already gone. */
export function atPast() {
	return invalid("args", "ticker: the one-shot time is in the past", { message: messages.message("atPast") });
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
					// Every ticker (the clock orders them itself:  is an optional column).
					all: (_args: Record<never, never>) => query(Jobs),
				},
			),
			schedule: ({ thing, target, prompt, everyMs, at, enabled }, ctx) =>
				self.tx(async (tx) => {
					if ((everyMs === undefined) === (at === undefined)) {
						throw everyMs !== undefined ? both() : neither();
					}
					const now = epochNow();
					const nextRun = nextRunOf({ everyMs, at }, enabled, now);
					return write(tx, {
						thing,
						target,
						prompt,
						...(everyMs === undefined ? {} : { everyMs }),
						...(at === undefined ? {} : { at }),
						enabled,
						...(nextRun === null ? {} : { nextRun }),
						lastStatus: "idle",
						runCount: 0,
					});
				}, ctx),
			patch: ({ thing, target, prompt, everyMs, at }, ctx) =>
				self.tx(async (tx) => {
					if (everyMs !== undefined && at !== undefined) throw both();
					const row = await rowIn(tx, thing);
					const schedule = { everyMs: row.everyMs ?? undefined, at: row.at ?? undefined };
					const changed = everyMs !== undefined || at !== undefined;
					const next = changed
						? everyMs !== undefined
							? { everyMs, at: undefined }
							: { everyMs: undefined, at }
						: schedule;
					const now = epochNow();
					const nextRun = changed ? nextRunOf(next, row.enabled, now) : (row.nextRun ?? undefined);
					return write(tx, {
						...row,
						...(target === undefined ? {} : { target }),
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
			record: ({ thing, status, error, lastRun, nextRun, enabled, countRun }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					return write(tx, {
						...row,
						...(lastRun === undefined ? {} : { lastRun }),
						nextRun: nextRun ?? undefined,
						...(enabled === undefined ? {} : { enabled }),
						lastStatus: status,
						lastError: error,
						runCount: row.runCount + (countRun ? 1 : 0),
					});
				}, ctx),
			drop: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(jobs, { thing });
					return null;
				}, ctx),
		};
	});
}

/** The refusal of a make naming both an interval and a one-shot time. */
function both() {
	return invalid("args", "ticker: give an interval or a one-shot time, not both", {
		message: messages.message("scheduleBoth"),
	});
}

/** The refusal of a make naming neither. */
function neither() {
	return invalid("args", "ticker: give an interval or a one-shot time", {
		message: messages.message("scheduleNone"),
	});
}
