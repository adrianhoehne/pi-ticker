// The ticker kind (`ticker.tick`): a scheduled prompt the session's own agent waits for and acts on. Read sees the
// ticker's whole row; Write changes the schedule and claims a due slot. An Editor of a place may make one there. Data
// only: every facet imports it.
import {
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { tickerPlugin } from "./plugin.ts";

/** A ticker's one view (`ticker.ticker`). */
export const TickView = tickerPlugin.view("ticker");

/** The shortest interval: one minute. */
export const MIN_EVERY_MS = 60_000;
/** The longest interval: 30 days. */
export const MAX_EVERY_MS = 2_592_000_000;
/** The longest prompt. */
export const PROMPT_MAX = 8_000;

/** How a ticker's last run went. */
export const TickStatus = oneOf("idle", "fired");

/** A ticker: its schedule, its prompt, and how its last run went. */
export const TickRow = obj({
	prompt: str({ min: 1, max: PROMPT_MAX }),
	everyMs: opt(int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS })),
	at: opt(EpochMs),
	enabled: bool(),
	nextRun: opt(EpochMs),
	lastRun: opt(EpochMs),
	lastStatus: TickStatus,
	runCount: int({ min: 0 }),
});
/** A ticker's row (see `TickRow`). */
export type TickRow = Static<typeof TickRow>;

/** What a claim did: fired the slot, answered a replay, or refused (`taken`, `stale`, `notDue`, `off`). */
export const ClaimWhy = oneOf("fired", "replay", "taken", "stale", "notDue", "off");

/** The answer of claiming a slot: whether this call got the tick, why, and the row after it. */
export const ClaimResult = obj({ fired: bool(), why: ClaimWhy, row: TickRow });
/** The answer of claiming a slot (see `ClaimResult`). */
export type ClaimResult = Static<typeof ClaimResult>;

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

/** What a make hands over. */
export const TickInput = obj({
	prompt: Prompt,
	everyMs: opt(Every),
	at: opt(EpochMs),
	enabled: opt(bool()),
});
/** What a make hands over (see `TickInput`). */
export type TickInput = Static<typeof TickInput>;

/** A row as 0.1.0 kept it: `failed` and `lastError` were declared but no code path wrote them. */
const TickRowV1 = obj({
	prompt: str({ min: 1, max: PROMPT_MAX }),
	everyMs: opt(int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS })),
	at: opt(EpochMs),
	enabled: bool(),
	nextRun: opt(EpochMs),
	lastRun: opt(EpochMs),
	lastStatus: oneOf("idle", "fired", "failed"),
	lastError: opt(str()),
	runCount: int({ min: 0 }),
});

/** Version 1: the ticker kind as 0.1.0 shipped it (its `tickFire` wrote a run without a slot). */
const TickKindV1 = tickerPlugin.thing("tick", {
	version: 1,
	make: { atLeast: editor },
	state: { tick: TickRowV1 },
	methods: {
		/** Changes the prompt or schedule; names only what changes. */
		update: method(obj({ prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRowV1),
		/** Switches the ticker on or off. */
		setEnabled: method(obj({ on: bool() }), TickRowV1),
		/** Writes one fired run and moves the schedule to its next slot. */
		tickFire: method(obj({}), TickRowV1),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["tick"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "update", "setEnabled", "tickFire"],
			atLeast: participant,
		},
	},
	input: TickInput,
});

/**
 * Version 2: `tickFire` becomes `claim({ slot, by })`, the guarded compare-and-set of one due slot.
 */
export const TickKind = TickKindV1.evolve((e) =>
	e
		.state("tick", TickRow)
		.result("update", TickRow)
		.result("setEnabled", TickRow)
		.removeMethod("tickFire")
		.addMethod("claim", obj({ slot: EpochMs, by: str() }), ClaimResult)
		.changeTick("write", { gives: ["read", "update", "setEnabled", "claim"] }),
);

/** A ticker's id. */
export type TickId = IdOf<typeof TickKind>;
export const TickId = str<TickId>();
