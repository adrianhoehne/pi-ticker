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
	str,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import {
	type FireResult,
	FireResult as FireResultSchema,
	MAX_EVERY_MS,
	MIN_EVERY_MS,
	NudgeRow,
	PROMPT_MAX,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { nudgePlugin } from "./plugin.ts";

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

const NudgeJobRow = obj({ thing: ThingId, nudge: NudgeRow });

export const NudgeStore = nudgePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		rows: queries(NudgeJobRow, { one: obj({ thing: ThingId }), all: obj({}) }),
		schedule: method(
			obj({
				thing: ThingId,
				prompt: Prompt,
				session: str(),
				everyMs: opt(Every),
				at: opt(EpochMs),
				enabled: bool(),
			}),
			NudgeRow,
		),
		patch: method(obj({ thing: ThingId, prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), NudgeRow),
		setEnabled: method(obj({ thing: ThingId, on: bool() }), NudgeRow),
		fire: method(obj({ thing: ThingId, slot: EpochMs, by: str() }), FireResultSchema),
		markFailed: method(obj({ thing: ThingId, slot: EpochMs, error: str({ max: 1_000 }) }), NudgeRow),
		drop: method(obj({ thing: ThingId })),
	},
});

const Jobs = nudgePlugin.table("jobs", {
	version: 1,
	columns: {
		thing: ThingId,
		prompt: str(),
		session: str(),
		everyMs: opt(int()),
		at: opt(EpochMs),
		enabled: bool(),
		nextRun: opt(EpochMs),
		lastRun: opt(EpochMs),
		lastStatus: str(),
		lastError: opt(str()),
		runCount: int(),
		lastSlot: opt(EpochMs),
		lastClaim: opt(str()),
	},
	key: ["thing"],
});

type JobColumns = {
	thing: ThingId;
	prompt: string;
	session: string;
	everyMs?: number;
	at?: EpochMs;
	enabled: boolean;
	nextRun?: EpochMs;
	lastRun?: EpochMs;
	lastStatus: string;
	lastError?: string;
	runCount: number;
	lastSlot?: EpochMs;
	lastClaim?: string;
};

function statusOf(text: string): NudgeRow["lastStatus"] {
	return text === "sent" || text === "failed" ? text : "idle";
}

function nudgeOf(row: JobColumns): NudgeRow {
	return {
		prompt: row.prompt,
		session: row.session,
		...(row.everyMs === undefined || row.everyMs === null ? {} : { everyMs: row.everyMs }),
		...(row.at === undefined || row.at === null ? {} : { at: row.at }),
		enabled: row.enabled,
		...(row.nextRun === undefined || row.nextRun === null ? {} : { nextRun: row.nextRun }),
		...(row.lastRun === undefined || row.lastRun === null ? {} : { lastRun: row.lastRun }),
		lastStatus: statusOf(row.lastStatus),
		...(row.lastError === undefined || row.lastError === null ? {} : { lastError: row.lastError }),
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
	return invalid("args", "nudge: give an interval or a one-shot time, not both", {
		message: messages.message("scheduleBoth"),
	});
}

export function neither() {
	return invalid("args", "nudge: give an interval or a one-shot time", {
		message: messages.message("scheduleNone"),
	});
}

export function atPast() {
	return invalid("args", "nudge: the one-shot time is in the past", {
		message: messages.message("atPast"),
	});
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(NudgeStore, (_params, self) => {
		const jobs = self.table(Jobs);
		const rowIn = async (tx: Tx, thing: ThingId): Promise<JobColumns> => {
			const row = await tx.get(jobs, { thing });
			if (row === undefined) throw invalid("args", `nudge: no nudge ${thing}`);
			return row;
		};
		const write = (tx: Tx, row: JobColumns): NudgeRow => {
			tx.put(jobs, row);
			return nudgeOf(row);
		};
		return {
			rows: self.queries(
				jobs,
				{ map: (row) => ({ thing: row.thing, nudge: nudgeOf(row) }) },
				{
					one: ({ thing }: { thing: ThingId }) => query(Jobs).where((row) => eq(row.thing, thing)),
					all: (_args: Record<never, never>) => query(Jobs),
				},
			),
			schedule: ({ thing, prompt, session, everyMs, at, enabled }, ctx) =>
				self.tx(async (tx) => {
					const now = epochNow();
					const nextRun = nextRunOf({ everyMs, at }, enabled, now);
					return write(tx, {
						thing,
						prompt,
						session,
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
						lastError: changed ? undefined : row.lastError,
					});
				}, ctx),
			setEnabled: ({ thing, on }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					const now = epochNow();
					const next = nextRunOf({ everyMs: row.everyMs ?? undefined, at: row.at ?? undefined }, on, now);
					return write(tx, { ...row, enabled: on, nextRun: next ?? undefined });
				}, ctx),
			fire: ({ thing, slot, by }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					const decided = decideFire(stateOf(row), slot, by, epochNow());
					if (!decided.fired) return { fired: false, why: decided.why, row: nudgeOf(row) };
					const written = write(tx, rowOf(decided.next, thing));
					return { fired: true, why: decided.why, row: written };
				}, ctx),
			markFailed: ({ thing, slot, error }, ctx) =>
				self.tx(async (tx) => {
					const row = await rowIn(tx, thing);
					if (row.lastSlot !== slot || row.lastStatus === "failed") return nudgeOf(row);
					return write(tx, { ...row, lastStatus: "failed", lastError: error });
				}, ctx),
			drop: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(jobs, { thing });
					return null;
				}, ctx),
		};
	});
}

export type FireState = NudgeRow & { readonly lastSlot?: EpochMs; readonly lastClaim?: string };

export function decideFire(
	state: FireState,
	slot: EpochMs,
	by: string,
	now: EpochMs,
): { fired: boolean; why: FireResult["why"]; next: FireState } {
	if (state.lastSlot === slot) {
		const mine = state.lastClaim === by;
		return { fired: mine, why: mine ? "replay" : "taken", next: state };
	}
	if (!state.enabled || state.nextRun === undefined) return { fired: false, why: "off", next: state };
	if (state.nextRun !== slot) return { fired: false, why: "stale", next: state };
	if (state.nextRun > now) return { fired: false, why: "notDue", next: state };
	const interval = state.everyMs !== undefined;
	const { lastSlot: _spent, lastClaim: _spentBy, ...rest } = state;
	const next: FireState = {
		...rest,
		lastRun: now,
		lastStatus: "sent",
		lastError: undefined,
		runCount: state.runCount + 1,
		lastSlot: slot,
		lastClaim: by,
		// An interval moves one interval from now; a one-shot is spent: off, no next run.
		nextRun: interval ? ((now + state.everyMs!) as EpochMs) : undefined,
		enabled: interval ? state.enabled : false,
	};
	return { fired: true, why: "fired", next };
}

function stateOf(row: JobColumns): FireState {
	return {
		...nudgeOf(row),
		...(row.lastSlot === undefined || row.lastSlot === null ? {} : { lastSlot: row.lastSlot }),
		...(row.lastClaim === undefined || row.lastClaim === null ? {} : { lastClaim: row.lastClaim }),
	};
}

function rowOf(state: FireState, thing: ThingId): JobColumns {
	const { lastSlot, lastClaim, ...nudge } = state;
	return {
		thing,
		prompt: nudge.prompt,
		session: nudge.session,
		...(nudge.everyMs === undefined ? {} : { everyMs: nudge.everyMs }),
		...(nudge.at === undefined ? {} : { at: nudge.at }),
		enabled: nudge.enabled,
		...(nudge.nextRun === undefined ? {} : { nextRun: nudge.nextRun }),
		...(nudge.lastRun === undefined ? {} : { lastRun: nudge.lastRun }),
		lastStatus: nudge.lastStatus,
		...(nudge.lastError === undefined ? {} : { lastError: nudge.lastError }),
		runCount: nudge.runCount,
		...(lastSlot === undefined ? {} : { lastSlot }),
		...(lastClaim === undefined ? {} : { lastClaim }),
	};
}
