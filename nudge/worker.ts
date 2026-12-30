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
import { MAX_EVERY_MS, MIN_EVERY_MS, NudgeId, NudgeKind, NudgeRow, PROMPT_MAX } from "./contract.ts";
import { nudgePlugin } from "./plugin.ts";

const NUDGE_FROM = `\`nudge\` from ${agentTool(Workspace.name, "things")} (\`kind: "${agentKind(NudgeKind.name)}"\`) or a make's answer`;

const Every = int({ min: MIN_EVERY_MS, max: MAX_EVERY_MS });
const Prompt = str({ min: 1, max: PROMPT_MAX });

const GUIDE =
	"A nudge is a prompt that lands in this session's chat on a schedule without parking the agent: the server " +
	"places it like any plugin's news, so the chat stays free between runs. Make one with " +
	"`nudge__nudge__make`; it fires whether or not you are working. To stop or change one, use " +
	`"nudge__nudge__set-enabled" or \`nudge__nudge__update\` (list them with \`kind: "${agentKind(NudgeKind.name)}"\`). ` +
	"You do not wait for a nudge — it arrives as a message when due.";

export default defineFacet((_host, self) => {
	thingTools(self, NudgeKind, {
		description: "Nudges: prompts placed into a session's chat on a schedule, without parking its agent.",
		instructions:
			"A nudge has `prompt`, either `everyMs` or `at`, and `enabled`. The server places each due prompt into the " +
			"session's chat as a plugin's message; nothing parks and the chat stays free. You never wait for a nudge — " +
			"it arrives as a message when due.",
		tools: ({ here }) => [make(here), show(), update(), setEnabled()],
	});

	self.contribute(HarnessPlugins, [
		{
			name: nudgePlugin.id("guide"),
			sections: [
				{
					key: "nudge",
					render: (input) =>
						input.agent.tools.some((tool) => tool.name === agentTool(NudgeKind.name, "make")) ? GUIDE : undefined,
				},
			],
		},
	]);
});

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a nudge in this session: \`prompt\` is placed into the target chat every \`everyMs\` milliseconds ` +
			`(60000 to 2592000000) or once at \`at\` (epoch ms, in the future), by the server — nothing parks. ` +
			`\`session\` names the target (any session by id; left out: this session). ` +
			`Answers \`{ nudge }\`. ${MAKER_NOTE}`,
		parameters: obj({
			name: str({ min: 1, max: 200 }),
			prompt: Prompt,
			everyMs: opt(Every),
			at: opt(EpochMs),
			enabled: opt(bool()),
			session: opt(str({ min: 1, max: 200 })),
		}),
		structuredOutputSchema: obj({ nudge: NudgeId }),
		execute: async ({ name, everyMs, at, enabled, prompt, session }, _api, context) =>
			answered({
				nudge: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							undefined,
							NudgeKind,
							{
								name,
								input: {
									prompt,
									...(session === undefined ? {} : { session }),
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

function show() {
	return defineTool({
		name: "show",
		description: `Reads a nudge: its \`prompt\`, \`everyMs\` or \`at\`, \`enabled\`, and how its last run went (${NUDGE_FROM}).`,
		parameters: obj({ nudge: NudgeId }),
		structuredOutputSchema: NudgeRow,
		replay: "safe",
		execute: async ({ nudge }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(NudgeKind, nudge, "read", ctx);
					return held.nudge.value;
				}, context),
			),
	});
}

function update() {
	return defineTool({
		name: "update",
		description:
			`Changes a nudge you may write (${NUDGE_FROM}): names only what changes. \`everyMs\` makes it an interval ` +
			"nudge, `at` a one-shot (epoch ms, in the future). Answers the new row.",
		parameters: obj({
			nudge: NudgeId,
			prompt: opt(Prompt),
			everyMs: opt(Every),
			at: opt(EpochMs),
		}),
		structuredOutputSchema: NudgeRow,
		execute: async ({ nudge, ...change }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(NudgeKind, nudge, "write", ctx);
					return await held.update(change, ctx);
				}, context),
			),
	});
}

function setEnabled() {
	return defineTool({
		name: "set-enabled",
		description:
			`Switches a nudge on or off (${NUDGE_FROM}). Turning it on restarts its schedule (an interval from now, ` +
			"a one-shot at its time, refused once that passed). Answers the new row.",
		parameters: obj({ nudge: NudgeId, on: bool() }),
		structuredOutputSchema: NudgeRow,
		execute: async ({ nudge, on }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(NudgeKind, nudge, "write", ctx);
					return await held.setEnabled({ on }, ctx);
				}, context),
			),
	});
}
