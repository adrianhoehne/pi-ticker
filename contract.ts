// The ticker kind (`ticker.tick`): a scheduled prompt for a session's agent. Read sees the ticker's whole row; Write
// changes the schedule and fires it by hand. An Editor of a place may make one there. Data only: every facet imports it.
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
	SessionId,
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
export const TickStatus = oneOf("idle", "success", "failed", "skipped");

/** One run's result, as a ticker's row keeps it. */
export const TickStatusValue = TickStatus;
/** One run's result (see `TickStatus`). */
export type TickStatusValue = Static<typeof TickStatus>;

/** A ticker: its schedule, its target session, and how its last run went. */
export const TickRow = obj({
	target: SessionId,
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
	target: SessionId,
	prompt: Prompt,
	everyMs: opt(Every),
	at: opt(EpochMs),
	enabled: opt(bool()),
});

/** A ticker: a prompt sent to a session's agent on a schedule. */
export const TickKind = tickerPlugin.thing("tick", {
	version: 1,
	make: { atLeast: editor },
	state: { tick: TickRow },
	methods: {
		/** Changes the target, prompt or schedule; names only what changes. */
		update: method(
			obj({ target: opt(SessionId), prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }),
			TickRow,
		),
		/** Switches the ticker on or off. */
		setEnabled: method(obj({ on: bool() }), TickRow),
		/** Sends the prompt now; the schedule stays as it is. */
		runNow: method(obj({}), TickRow),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["tick"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "update", "setEnabled", "runNow"],
			atLeast: participant,
		},
	},
	input: TickInput,
});

/** A ticker's id. */
export type TickId = IdOf<typeof TickKind>;
export const TickId = str<TickId>();
