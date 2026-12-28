// The ticker kind on a session's worker: an acting kind (nothing is held for it), its tools in its kind's code-mode
// namespace `ticker__tick`: `make` a ticker in the session or a place with a role, `show` its row, `update` its target,
// prompt or schedule, `set_enabled` it on or off, `run_now` it by hand. Deleting a ticker is the built-in `remove`
// tool's (a thing living at a place). The agent finds tickers with `pi__things__workspace__things`.
import {
	agentTool,
	bool,
	defineFacet,
	EpochMs,
	int,
	obj,
	opt,
	SessionId,
	str,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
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

export default defineFacet((_host, self) => {
	thingTools(self, TickKind, {
		description: "Tickers: prompts a session's agent gets on a schedule.",
		tools: ({ here }) => [make(here), show(), update(), setEnabled(), runNow()],
	});
});

/** `ticker__tick__make`: a ticker in the session, or in `workspace`. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a ticker in your session, or in a place (${WORKSPACE_FROM}): \`target\` is the session whose agent ` +
			`gets \`prompt\` on a schedule, either every \`everyMs\` milliseconds (60000 to 2592000000) or once at ` +
			`\`at\` (epoch ms, in the future). Answers \`{ tick }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			target: SessionId,
			prompt: Prompt,
			everyMs: opt(Every),
			at: opt(EpochMs),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({ tick: TickId }),
		execute: async ({ workspace, name, everyMs, at, enabled, target, prompt }, _api, context) =>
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
									target,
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
		description: `Reads a ticker: its \`target\`, \`prompt\`, \`everyMs\` or \`at\`, \`enabled\`, and how its last run went (${TICK_FROM}).`,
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

/** `ticker__tick__update`: changes the target, prompt or schedule. */
function update() {
	return defineTool({
		name: "update",
		description:
			`Changes a ticker you may write (${TICK_FROM}): names only what changes. \`everyMs\` makes it an interval ` +
			"ticker, `at` a one-shot (epoch ms, in the future). Answers the new row.",
		parameters: obj({
			tick: TickId,
			target: opt(SessionId),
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
		name: "set_enabled",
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

/** `ticker__tick__run_now`: sends the prompt now. */
function runNow() {
	return defineTool({
		name: "run_now",
		description: `Sends a ticker's prompt now, without moving its schedule (${TICK_FROM}). Works while it is off. Answers the new row.`,
		parameters: obj({ tick: TickId }),
		structuredOutputSchema: TickRow,
		execute: async ({ tick }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(TickKind, tick, "write", ctx);
					return await held.runNow({}, ctx);
				}, context),
			),
	});
}

export { tickerPlugin };
