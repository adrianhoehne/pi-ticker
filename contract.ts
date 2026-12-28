// The ticker kind (`ticker.tick`): a scheduled prompt the session's own agent waits for and acts on. Read sees the
// ticker's whole row; Write changes the schedule and fires it by hand. An Editor of a place may make one there. Data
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
export const TickStatus = oneOf("idle", "fired", "failed");

/** One run's result, as a ticker's row keeps it. */
export const TickStatusValue = TickStatus;
/** One run's result (see `TickStatus`). */
export type TickStatusValue = Static<typeof TickStatus>;

/** A ticker: its schedule, its prompt, and how its last run went. */
export const TickRow = obj({
	prompt: str({ min: 1, max: PROMPT_MAX }),
	everyMs: opt(int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS })),
	at: opt(EpochMs),
	enabled: bool(),
	nextRun: opt(EpochMs),
	lastRun: opt(EpochMs),
	lastStatus: TickStatus,
	lastError: opt(str()),
	runCount: int({ min: 0 }),
});
/** A ticker's row (see `TickRow`). */
export type TickRow = Static<typeof TickRow>;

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

/** A ticker: a prompt this session's agent gets on a schedule. */
export const TickKind = tickerPlugin.thing("tick", {
	version: 1,
	make: { atLeast: editor },
	state: { tick: TickRow },
	methods: {
		/** Changes the prompt or schedule; names only what changes. */
		update: method(obj({ prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRow),
		/** Switches the ticker on or off. */
		setEnabled: method(obj({ on: bool() }), TickRow),
		/** Writes one fired run and moves the schedule to its next slot. Called by the wait tool when due. */
		tickFire: method(obj({}), TickRow),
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

/** A ticker's id. */
export type TickId = IdOf<typeof TickKind>;
export const TickId = str<TickId>();
