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

export const TickRowV1 = obj({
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

export type TickRowV1 = Static<typeof TickRowV1>;

const TickKindV1 = tickerPlugin.thing("tick", {
	version: 1,
	make: { atLeast: editor },
	state: { tick: TickRowV1 },
	methods: {
		update: method(obj({ prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), TickRowV1),

		setEnabled: method(obj({ on: bool() }), TickRowV1),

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

export const TickKind = TickKindV1.evolve((e) =>
	e
		.state("tick", TickRow)
		.result("update", TickRow)
		.result("setEnabled", TickRow)
		.removeMethod("tickFire")
		.addMethod("claim", obj({ slot: EpochMs, by: str() }), ClaimResult)
		.changeTick("write", { gives: ["read", "update", "setEnabled", "claim"] }),
);

export type TickId = IdOf<typeof TickKind>;
export const TickId = str<TickId>();
