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
import { nudgePlugin } from "./plugin.ts";

export const NudgeView = nudgePlugin.view("nudge");

export const MIN_EVERY_MS = 60_000;
export const MAX_EVERY_MS = 2_592_000_000;
export const PROMPT_MAX = 8_000;

export const NudgeStatus = oneOf("idle", "sent", "failed");

export const NudgeRow = obj({
	prompt: str({ min: 1, max: PROMPT_MAX }),
	session: str({ min: 1 }),
	everyMs: opt(int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS })),
	at: opt(EpochMs),
	enabled: bool(),
	nextRun: opt(EpochMs),
	lastRun: opt(EpochMs),
	lastStatus: NudgeStatus,
	lastError: opt(str({ max: 1_000 })),
	runCount: int({ min: 0 }),
});
export type NudgeRow = Static<typeof NudgeRow>;

export const FireWhy = oneOf("fired", "replay", "taken", "stale", "notDue", "off");

export const FireResult = obj({ fired: bool(), why: FireWhy, row: NudgeRow });
export type FireResult = Static<typeof FireResult>;

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });
const Session = str({ min: 1, max: 200 });

export const NudgeInput = obj({
	prompt: Prompt,
	session: opt(Session),
	everyMs: opt(Every),
	at: opt(EpochMs),
	enabled: opt(bool()),
});
export type NudgeInput = Static<typeof NudgeInput>;

export const NudgeKind = nudgePlugin.thing("nudge", {
	version: 1,
	make: { atLeast: editor },
	state: { nudge: NudgeRow },
	methods: {
		update: method(obj({ prompt: opt(Prompt), everyMs: opt(Every), at: opt(EpochMs) }), NudgeRow),
		setEnabled: method(obj({ on: bool() }), NudgeRow),
	},
	ticks: {
		read: { label: messages.message("nudgeRead"), gives: ["nudge"], atLeast: viewer },
		write: {
			label: messages.message("nudgeWrite"),
			gives: ["read", "update", "setEnabled"],
			atLeast: participant,
		},
	},
	input: NudgeInput,
});

export type NudgeId = IdOf<typeof NudgeKind>;
export const NudgeId = str<NudgeId>();
