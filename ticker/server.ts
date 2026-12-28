import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { TickKind, type TickRow } from "./contract.ts";
import { narrowTick, serveStore, TickerStore } from "./store.ts";

const EMPTY_TICK: TickRow = {
	prompt: "-",
	enabled: false,
	lastStatus: "idle",
	runCount: 0,
};

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, TickKind, {
		implement: ({ thing, self }) => {
			const store = self.get(TickerStore, {});

			let read: ReturnType<typeof liveRow> | undefined;
			const liveRow = () => self.liveQuery(store.rows.one, { thing }, { first: 1 });
			const theRow = () => {
				if (read === undefined) read = liveRow();
				return read;
			};
			return {
				tick: () =>
					self.derive([theRow()], ([{ rows }]) => (rows[0] === undefined ? EMPTY_TICK : narrowTick(rows[0].tick))),
				update: ({ prompt, everyMs, at }, ctx) => store.patch({ thing, prompt, everyMs, at }, ctx),
				setEnabled: ({ on }, ctx) => store.setEnabled({ thing, on }, ctx),
				claim: ({ slot, by }, ctx) => store.claim({ thing, slot, by }, ctx),
			};
		},

		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(TickerStore, {})).schedule(
				{
					thing,
					prompt: input.prompt,
					everyMs: input.everyMs,
					at: input.at,
					enabled: input.enabled ?? true,
				},
				ctx,
			);
		},

		deleted: async (thing, ctx) => {
			await (await ctx.get(TickerStore, {})).drop({ thing }, ctx);
		},
	});
});
