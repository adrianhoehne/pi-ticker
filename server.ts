// The ticker plugin on the server: the store, the clock that wakes due tickers, and the ticker kind (its state derives
// from the store row; its methods change the row or send a prompt now).
import {
	type Ctx,
	contribute,
	defineFacet,
	epochNow,
	type FacetHost,
	isChordError,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { afterFire, type ClockDeps, type ClockJob, type FireOutcome, manualRequestId, runTickClock } from "./clock.ts";
import { TickKind, type TickRow } from "./contract.ts";
import { tickerPlugin } from "./plugin.ts";
import { serveStore, TickerStore } from "./store.ts";

/** The clock object: kept live from the start by `contribute`, it holds the loop and its `wake` cuts a sleep short. */
const TickerClock = tickerPlugin.local("clock", {
	version: 1,
	params: {},
	members: {
		/** Wakes the clock from its wait: it reads the tickers again. */
		wake: method(obj({})),
	},
});

/** How many tickers one read of the clock reads. */
const JOBS_MAX = 500;

/** The row a ticker without one reads as (never after its make's commit; a state needs a value). */
const EMPTY_TICK: TickRow = {
	target: "" as SessionId,
	prompt: "",
	enabled: false,
	lastStatus: "idle",
	runCount: 0,
};

export default defineFacet((host) => {
	serveStore(host);
	serveClock(host);
	// The clock runs from the start, not once something asks for it: the reference keeps its object live.
	contribute(host, tickerPlugin.id("clock-live"), (self) => {
		self.get(TickerClock, {});
	});
	thingServer(host, TickKind, {
		implement: ({ thing, self }) => {
			const store = self.get(TickerStore, {});
			const runtime = self.registry(ServerRuntime);
			// The ticker's one row, read live; declared by whichever builder runs first.
			let read: ReturnType<typeof liveRow> | undefined;
			const liveRow = () => self.liveQuery(store.rows.one, { thing }, { first: 1 });
			const theRow = () => {
				if (read === undefined) read = liveRow();
				return read;
			};
			return {
				tick: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.tick ?? EMPTY_TICK),
				update: ({ target, prompt, everyMs, at }, ctx) =>
					store.patch({ thing, target, prompt, everyMs, at }, ctx).then(async (row) => {
						await wake(ctx);
						return row;
					}),
				setEnabled: ({ on }, ctx) =>
					store.setEnabled({ thing, on }, ctx).then(async (row) => {
						await wake(ctx);
						return row;
					}),
				runNow: async (_args, ctx) => {
					const found = await store.rows.one.page({ thing }, 1, ctx);
					const row = found.items[0]?.tick;
					if (row === undefined) throw new Error(`ticker: no ticker ${thing}`);
					const now = epochNow();
					const outcome = await fireJob(runtime, { thing, row }, manualRequestId(thing, now), ctx);
					const written = await store.record(
						{
							thing,
							status: outcome.ok ? "success" : "failed",
							error: outcome.ok ? undefined : outcome.message,
							lastRun: now,
							nextRun: row.nextRun,
							countRun: true,
						},
						ctx,
					);
					return written;
				},
			};
		},
		/** A new ticker's row, before the commit that makes the thing; a throw makes nothing. */
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(TickerStore, {})).schedule(
				{
					thing,
					target: input.target,
					prompt: input.prompt,
					everyMs: input.everyMs,
					at: input.at,
					enabled: input.enabled ?? true,
				},
				ctx,
			);
			await wake(ctx);
		},
		/** Its row goes with it. The things layer may run this again: `drop` is safe to repeat. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(TickerStore, {})).drop({ thing }, ctx);
		},
	});
});

/** Wakes the clock from its wait, so a change made now is seen at once. */
async function wake(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	try {
		await (await ctx.get(TickerClock, {})).wake({}, ctx);
	} catch {
		// The clock not running is no failure of the change that woke it.
	}
}

/** Serves `TickerClock` on `host`: the loop that wakes due tickers. */
function serveClock(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TickerClock, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(TickerStore, {});
		/** Cuts the wait under way, if the clock sleeps: the loop reads the tickers again. */
		const waiting: { cut: (() => void) | undefined } = { cut: undefined };
		self.onLive(async (ctx) => {
			const deps = clockDeps(runtime, store, ctx, waiting);
			try {
				await runTickClock(deps, ctx.abortSignal);
			} catch (error) {
				if (ctx.abortSignal?.aborted !== true) reportError("ticker: the clock stopped", error, ctx);
			}
		});
		return {
			wake: async () => {
				waiting.cut?.();
				return null;
			},
		};
	});
}

/** The clock's reads and writes, on `ctx` as the server. */
function clockDeps(
	runtime: { readonly value: ServerRuntime },
	store: {
		readonly rows: {
			readonly all: {
				page(args: object, limit: number, context: Ctx<PiRoamPrincipal>): Promise<{ items: ClockRows }>;
			};
		};
		record(outcome: Parameters<ClockDeps["record"]>[0], ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	},
	ctx: Ctx<PiRoamPrincipal>,
	waiting: { cut: (() => void) | undefined },
): ClockDeps {
	return {
		now: () => epochNow(),
		sleep: async (ms, signal) => {
			const round = new AbortController();
			const onAbort = () => round.abort();
			signal?.addEventListener("abort", onAbort, { once: true });
			const cut = () => round.abort();
			waiting.cut = cut;
			try {
				await sleep(ms, withAbortSignal(round.signal, ctx));
			} catch (error) {
				// The loop ended: go on to its end. Woken by `wake`: the loop reads the tickers again.
				if (ctx.abortSignal?.aborted === true) throw error;
			} finally {
				signal?.removeEventListener("abort", onAbort);
				if (waiting.cut === cut) waiting.cut = undefined;
			}
		},
		jobs: async () => {
			const { items } = await store.rows.all.page({}, JOBS_MAX, ctx);
			return items.map(({ thing, tick }) => ({ thing, row: tick }) satisfies ClockJob);
		},
		fire: (job, requestId) => fireJob(runtime, job, requestId, ctx),
		record: async (outcome) => void (await store.record(outcome, ctx)),
	};
}

/** What the clock reads from the store's `all` query: every ticker's thing and row. */
type ClockRows = readonly { readonly thing: ClockJob["thing"]; readonly tick: TickRow }[];

/** Sends a ticker's prompt to its target session, as the plugin. */
async function fireJob(
	runtime: { readonly value: ServerRuntime },
	job: ClockJob,
	requestId: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<FireOutcome> {
	try {
		await runtime.value.host.root(
			async (root) =>
				await (await root.get(SessionControl, { session: job.row.target })).send(
					{
						text: job.row.prompt,
						author: { kind: "plugin", plugin: tickerPlugin.name, name: "Ticker" },
						requestId,
						whenBusy: "followUp",
					},
					root,
				),
			ctx,
		);
		return { ok: true };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		// The target session's work ended (archived or removed): the ticker turns off. Any other refusal keeps the
		// schedule.
		const ended = isChordError(error, "forbidden") || isChordError(error, "gone") || isChordError(error, "released");
		return { ok: false, ended, message };
	}
}

export { afterFire, serveClock };
