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

export const TickView = tickerPlugin.view("ticker");

export const MIN_EVERY_MS = 60_000;
export const MAX_EVERY_MS = 2_592_000_000;
export const PROMPT_MAX = 8_000;

export const TickStatus = oneOf("idle", "fired");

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
export type TickRow = Static<typeof TickRow>;

export const ClaimWhy = oneOf("fired", "replay", "taken", "stale", "notDue", "off");

export const ClaimResult = obj({ fired: bool(), why: ClaimWhy, row: TickRow });
export type ClaimResult = Static<typeof ClaimResult>;

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

export const TickInput = obj({
	prompt: Prompt,
	everyMs: opt(Every),
	at: opt(EpochMs),
	enabled: opt(bool()),
});
export type TickInput = Static<typeof TickInput>;

export const TickKind = tickerPlugin.thing("tick", {
	version: 1,
	make: { atLeast: editor },
	state: { tick: TickRow },
	methods: {
		update: method(obj({ prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRow),
		setEnabled: method(obj({ on: bool() }), TickRow),
		claim: method(obj({ slot: EpochMs, by: str() }), ClaimResult),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["tick"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "update", "setEnabled", "claim"],
			atLeast: participant,
		},
	},
	input: TickInput,
});

export type TickId = IdOf<typeof TickKind>;
export const TickId = str<TickId>();
