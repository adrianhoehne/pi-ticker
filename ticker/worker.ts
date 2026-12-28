// The ticker kind on a session's worker: an acting kind (nothing is held for it), its tools in its kind's code-mode
// namespace `ticker__tick`: `make`, `show`, `update`, `set_enabled` and `wait`. `wait` parks the call until the
// ticker's next run; when it returns `due: true` the agent does the ticker's prompt in this session. Deleting a ticker
// is the built-in `remove` tool's (a thing living at a place). The prompt section tells the agent to park again at the
// end of its turn.
import {
	agentTool,
	bool,
	defineFacet,
	EpochMs,
	epochNow,
	int,
	obj,
	opt,
	str,
	Workspace,
	WorkspaceId,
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
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { MAX_EVERY_MS, MIN_EVERY_MS, PROMPT_MAX, TickId, TickKind, TickRow } from "./contract.ts";
import { tickerPlugin } from "./plugin.ts";

/** Where a ticker's id comes from, as the tools' descriptions say it. */
const TICK_FROM = `\`tick\` from ${agentTool(Workspace.name, "things")} (\`kind: "${TickKind.name}"\`) or a make's answer`;

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

/** What the agent reads about waiting, in every conversation of every session. */
const GUIDE =
	"A ticker wakes this session's agent: a prompt it waits for on a schedule. To wait for one, call " +
	"`ticker__tick__wait({ tick })` at the end of your turn, for each ticker of this session that is on. Its call " +
	"parks until the ticker's next run and keeps the worker up. When it returns `due: true`, do what the `prompt` " +
	"asks, then call `wait` again with the new `row.nextRun`. `due: false` means the ticker is off: nothing to do.";

export default defineFacet((_host, self) => {
	thingTools(self, TickKind, {
		description: "Tickers: prompts this session's agent gets on a schedule.",
		instructions: `A ticker has \`prompt\`, either \`everyMs\` or \`at\`, and \`enabled\`. Call \`wait\` at the end of your turn for every ticker of this session that is on: it parks until the ticker's next run and keeps the worker up; with \`due: true\` do the \`prompt\`, then wait again.`,
		tools: ({ here }) => [make(here), show(), update(), setEnabled(), wait()],
	});
	self.contribute(HarnessPlugins, [
		{
			name: tickerPlugin.id("guide"),
			sections: [{ key: "ticker", render: () => GUIDE }],
		},
	]);
});

/** `ticker__tick__make`: a ticker in the session, or in `workspace`. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a ticker in your session, or in a place (${WORKSPACE_FROM}): \`prompt\` is what this session's agent ` +
			`gets every \`everyMs\` milliseconds (60000 to 2592000000) or once at \`at\` (epoch ms, in the future). ` +
			`Answers \`{ tick }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			prompt: Prompt,
			everyMs: opt(Every),
			at: opt(EpochMs),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({ tick: TickId }),
		execute: async ({ workspace, name, everyMs, at, enabled, prompt }, _api, context) =>
			answered({
				tick: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace,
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

/** `ticker__tick__wait`: parks the call until the ticker is due, then writes the run and answers the row. */
function wait() {
	return defineTool({
		name: "wait",
		description:
			`Waits until a ticker you may read is due (${TICK_FROM}). Parks the call until the ticker's next run; the ` +
			"worker stays up until then. Answers `{ due, tick, row }`: with `due: true`, do the ticker's `prompt` now " +
			"and call `wait` again with the new `row.nextRun`; with `due: false` the ticker is off and there is nothing " +
			"to do.",
		parameters: obj({ tick: TickId }),
		structuredOutputSchema: obj({ due: bool(), tick: TickId, row: TickRow }),
		execute: async ({ tick }, _api, context) => {
			const row = await chord(async (ctx) => (await getThingWith(TickKind, tick, "read", ctx)).tick.value, context);
			if (!row.enabled || row.nextRun === undefined) return answered({ due: false, tick, row });
			if (row.nextRun > epochNow()) return { kind: "sleep", until: row.nextRun };
			const fired = await chord(
				async (ctx) => await (await getThingWith(TickKind, tick, "write", ctx)).tickFire({}, ctx),
				context,
			);
			return answered({ due: true, tick, row: fired });
		},
	});
}
