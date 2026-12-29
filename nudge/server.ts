import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { NudgeKind } from "./contract.ts";
import { nudgePlugin } from "./plugin.ts";
import { NudgeScheduler } from "./scheduler.ts";
import { NudgeStore, serveStore } from "./store.ts";

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, NudgeKind, {
		implement: ({ thing, self }) => {
			const store = self.get(NudgeStore, {});

			let read: ReturnType<typeof liveRow> | undefined;
			const liveRow = () => self.liveQuery(store.rows.one, { thing }, { first: 1 });
			const theRow = () => {
				if (read === undefined) read = liveRow();
				return read;
			};
			return {
				nudge: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.nudge ?? EMPTY_NUDGE),
				update: ({ prompt, everyMs, at }, ctx) => store.patch({ thing, prompt, everyMs, at }, ctx),
				setEnabled: ({ on }, ctx) => store.setEnabled({ thing, on }, ctx),
			};
		},

		making: async ({ thing, workspace, input }, ctx) => {
			await (await ctx.get(NudgeStore, {})).schedule(
				{
					thing,
					prompt: input.prompt,
					session: input.session ?? workspace,
					everyMs: input.everyMs,
					at: input.at,
					enabled: input.enabled ?? true,
				},
				ctx,
			);
		},

		deleted: async (thing, ctx) => {
			await (await ctx.get(NudgeStore, {})).drop({ thing }, ctx);
		},
	});

	// The scheduler is a native of the plugin's object: its end (a reload, the server's close) stops it, and a
	// successor starts only after that close (Chord §§13, 21), so one nudge never fires twice side by side.
	contribute(host, nudgePlugin.id("scheduler"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(NudgeStore, {});
		const scheduler = new NudgeScheduler(store, () => runtime.value.host);
		self.open(
			async () => {
				scheduler.start();
				return scheduler;
			},
			(live) => live.close(),
		);
	});
});

const EMPTY_NUDGE = {
	prompt: "-",
	session: "",
	enabled: false,
	lastStatus: "idle" as const,
	runCount: 0,
};
