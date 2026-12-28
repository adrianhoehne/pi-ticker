// The ticker plugin on the server: the store and the ticker kind (its state derives from the store row; its methods
// change the row or write a fired run).
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { TickKind, type TickRow } from "./contract.ts";
import { serveStore, TickerStore } from "./store.ts";

/**
 * The row a ticker without one reads as: never after its make's commit, but a state member needs a value, and the
 * value keeps the kind's own schema (a prompt of at least one character).
 */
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
			// The ticker's one row, read live; declared by whichever builder runs first.
			let read: ReturnType<typeof liveRow> | undefined;
			const liveRow = () => self.liveQuery(store.rows.one, { thing }, { first: 1 });
			const theRow = () => {
				if (read === undefined) read = liveRow();
				return read;
			};
			return {
				tick: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.tick ?? EMPTY_TICK),
				update: ({ prompt, everyMs, at }, ctx) => store.patch({ thing, prompt, everyMs, at }, ctx),
				setEnabled: ({ on }, ctx) => store.setEnabled({ thing, on }, ctx),
				claim: ({ slot, by }, ctx) => store.claim({ thing, slot, by }, ctx),
			};
		},
		/** A new ticker's row, before the commit that makes the thing; a throw makes nothing. */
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
		/** Its row goes with it. The things layer may run this again: `drop` is safe to repeat. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(TickerStore, {})).drop({ thing }, ctx);
		},
	});
});
