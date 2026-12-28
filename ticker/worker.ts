// The ticker kind on a session's worker: an acting kind (nothing is held for it), its tools in its kind's code-mode
// namespace `ticker__tick`: `make`, `show`, `update`, `set_enabled` and `wait`. `wait` parks the call until the
// ticker's next run; when it returns `due: true` the agent does the ticker's prompt in this session. Deleting a ticker
// is the built-in `remove` tool's (a thing living at a place). The prompt section tells the agent to park again at the
// end of its turn.
import {
	agentKind,
	agentTool,
	bool,
	defineFacet,
	EpochMs,
	int,
	obj,
	opt,
	str,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { ClaimResult } from "./contract.ts";
import { MAX_EVERY_MS, MIN_EVERY_MS, PROMPT_MAX, TickId, TickKind, TickRow } from "./contract.ts";
import { tickerPlugin } from "./plugin.ts";
import { waitStep } from "./wait-step.ts";

/** Where a ticker's id comes from, as the tools' descriptions say it. */
const TICK_FROM = `\`tick\` from ${agentTool(Workspace.name, "things")} (\`kind: "${agentKind(TickKind.name)}"\`) or a make's answer`;

/** The wait tool's installed name: the prompt section goes only where the tool is offered (the main conversation). */
const WAIT_TOOL = agentTool(TickKind.name, "wait");

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

/** What the agent reads about waiting, where it may call the tool. */
const GUIDE =
	"A ticker wakes this session's agent: a prompt it waits for on a schedule. To wait for one, call " +
	"`ticker__tick__wait({ tick })` at the end of your turn, for each ticker of this session that is on (list them " +
	`with \`kind: "${agentKind(TickKind.name)}"\`). Its call parks until the ticker's next run and keeps the worker ` +
	"up. When it returns `due: true`, do what the `prompt` asks, then call `wait` again. `due: false` means no tick " +
	"for this call: the ticker is off, or another call took this slot.";

export default defineFacet((_host, self) => {
	thingTools(self, TickKind, {
		description: "Tickers: prompts this session's agent gets on a schedule.",
		instructions: `A ticker has \`prompt\`, either \`everyMs\` or \`at\`, and \`enabled\`. Call \`wait\` at the end of your turn for every ticker of this session that is on: it parks until the ticker's next run and keeps the worker up; with \`due: true\` do the \`prompt\`, then wait again. \`due: false\` means the ticker is off or another call took the slot.`,
		tools: ({ here }) => [make(here), show(), update(), setEnabled(), wait()],
	});
	// Only where `wait` is offered: in a subagent's conversation the tool is not (scope "main"), and advice to call
	// it would send the subagent into a refusal.
	self.contribute(HarnessPlugins, [
		{
			name: tickerPlugin.id("guide"),
			sections: [
				{
					key: "ticker",
					render: (input) => (input.agent.tools.some((tool) => tool.name === WAIT_TOOL) ? GUIDE : undefined),
				},
			],
		},
	]);
});

/** `ticker__tick__make`: a ticker in this session. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a ticker in this session: \`prompt\` is what this session's agent gets every \`everyMs\` milliseconds ` +
			`(60000 to 2592000000) or once at \`at\` (epoch ms, in the future). Answers \`{ tick }\`. ${MAKER_NOTE}`,
		parameters: obj({
			name: str({ min: 1, max: 200 }),
			prompt: Prompt,
			everyMs: opt(Every),
			at: opt(EpochMs),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({ tick: TickId }),
		execute: async ({ name, everyMs, at, enabled, prompt }, _api, context) =>
			answered({
				tick: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							undefined,
							TickKind,
							{
								name,
								input: {
									prompt,
									...(everyMs === undefined ? {} : { everyMs }),
									...(at === undefined ? {} : { at }),
									...(enabled === undefined ? {} : { enabled }),
								},
							},
							ctx,
						),
					context,
				),
			}),
	});
}

/** `ticker__tick__show`: a ticker's row, config and status. */
function show() {
	return defineTool({
		name: "show",
		description: `Reads a ticker: its \`prompt\`, \`everyMs\` or \`at\`, \`enabled\`, and how its last run went (${TICK_FROM}).`,
		parameters: obj({ tick: TickId }),
		structuredOutputSchema: TickRow,
		replay: "safe",
		execute: async ({ tick }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(TickKind, tick, "read", ctx);
					return held.tick.value;
				}, context),
			),
	});
}

/** `ticker__tick__update`: changes the prompt or schedule. */
function update() {
	return defineTool({
		name: "update",
		description:
			`Changes a ticker you may write (${TICK_FROM}): names only what changes. \`everyMs\` makes it an interval ` +
			"ticker, `at` a one-shot (epoch ms, in the future). Answers the new row.",
		parameters: obj({
			tick: TickId,
			prompt: opt(Prompt),
			everyMs: opt(Every),
			at: opt(EpochMs),
		}),
		structuredOutputSchema: TickRow,
		execute: async ({ tick, ...change }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(TickKind, tick, "write", ctx);
					return await held.update(change, ctx);
				}, context),
			),
	});
}

/** `ticker__tick__set_enabled`: switches the ticker on or off. */
function setEnabled() {
	return defineTool({
		name: "set-enabled",
		description:
			`Switches a ticker on or off (${TICK_FROM}). Turning it on restarts its schedule (an interval from now, ` +
			"a one-shot at its time, refused once that passed). Answers the new row.",
		parameters: obj({ tick: TickId, on: bool() }),
		structuredOutputSchema: TickRow,
		execute: async ({ tick, on }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(TickKind, tick, "write", ctx);
					return await held.setEnabled({ on }, ctx);
				}, context),
			),
	});
}

/** A parked wait's checkpoint: the slot it waits for. */
type WaitCheckpoint = { readonly slot: EpochMs };

/** What one attempt of `wait` read and decided inside its one Chord scope. */
type WaitAttempt =
	| { readonly step: { readonly kind: "off" }; readonly row: TickRow }
	| {
			readonly step: { readonly kind: "park"; readonly slot: EpochMs; readonly until: EpochMs };
			readonly row: TickRow;
	  }
	| {
			readonly step: { readonly kind: "claim"; readonly slot: EpochMs };
			readonly row: TickRow;
			readonly claimed: ClaimResult;
	  };

/** `ticker__tick__wait`: parks until the ticker is due, claims that slot once, answers the row. */
function wait() {
	return defineTool({
		name: "wait",
		scope: "main",
		description:
			`Waits until a ticker you may write is due (${TICK_FROM}). Parks the call until the ticker's next run; ` +
			"the worker stays up until then. Answers `{ due, tick, row }`: with `due: true`, do the ticker's `prompt` " +
			"now and call `wait` again; `due: false` means the ticker is off, or another call took this slot.",
		parameters: obj({ tick: TickId }),
		structuredOutputSchema: obj({ due: bool(), tick: TickId, row: TickRow }),
		// A wake reruns `execute`: it must claim the same slot and count it once (the store's claim is a
		// compare-and-set on the slot, and a replay by the same call gets its tick again).
		replay: "safe",
		execute: async ({ tick }, api, context) => {
			const by = `${api.conversationId}:${api.callId}`;
			const now = () => api.now() as EpochMs;
			// The slot the call parked for; none on a fresh call.
			let parked: EpochMs | undefined = (api.checkpoint as WaitCheckpoint | undefined)?.slot;
			// A moved schedule makes the parked slot stale: the read after it says what to do, so try a few times.
			for (let attempt = 0; attempt < 3; attempt++) {
				const checkpoint = parked;
				const tried: WaitAttempt = await chord(async (ctx): Promise<WaitAttempt> => {
					const held = await getThingWith(TickKind, tick, "write", ctx);
					const row = held.tick.value;
					const step = waitStep(row, checkpoint, now());
					if (step.kind === "off") return { step, row };
					if (step.kind === "park") return { step, row };
					const claimed = await held.claim({ slot: step.slot, by }, ctx);
					return { step, row, claimed };
				}, context);
				if (tried.step.kind === "off") return answered({ due: false, tick, row: tried.row });
				if (tried.step.kind === "park") {
					return {
						kind: "sleep",
						until: tried.step.until,
						checkpoint: { slot: tried.step.slot } satisfies WaitCheckpoint,
					};
				}
				const { claimed } = tried as Extract<WaitAttempt, { step: { kind: "claim" } }>;
				if (claimed.fired) return answered({ due: true, tick, row: claimed.row });
				if (claimed.why === "taken" || claimed.why === "off") {
					return answered({ due: false, tick, row: claimed.row });
				}
				if (claimed.why === "notDue") {
					// The row said due, the store's clock says not yet (clock skew): wait a moment and look again.
					const slot = tried.step.slot;
					return {
						kind: "sleep",
						until: Math.max(slot, (now() + 1000) as EpochMs) as EpochMs,
						checkpoint: { slot } satisfies WaitCheckpoint,
					};
				}
				// stale: the schedule moved; read the row again without the old checkpoint.
				parked = undefined;
			}
			const row = await chord(async (ctx) => (await getThingWith(TickKind, tick, "read", ctx)).tick.value, context);
			return answered({ due: false, tick, row });
		},
	});
}
