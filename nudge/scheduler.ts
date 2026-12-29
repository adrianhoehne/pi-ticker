import {
	BACKGROUND_CONTEXT,
	type EpochMs,
	epochNow,
	type Host,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { nudgePlugin } from "./plugin.ts";
import type { NudgeStore } from "./store.ts";

/** How often the scheduler looks for nudges that came due. */
export const POLL_MS = 5_000;

/** The scheduler's claim name: a fire is recorded under it, so one slot fires once and a retry replays it. */
export const SCHEDULER_BY = "nudge-scheduler";

/**
 * The nudge scheduler on the server: every `POLL_MS` it reads the store's rows, claims the ones due (guarded, so one
 * slot fires once) and places their prompt into the target session as a plugin's input through the sessions plugin's
 * `SessionControl` — the same way a webhook's news lands. Nothing parks: the session's agent is not held, a busy one
 * gets the message queued (`followUp`), an idle one starts working on it. A send that fails is recorded on the row
 * (`lastStatus: "failed"`, `lastError`); its slot is spent either way — the schedule moves on, never loops on a refusal.
 */
export class NudgeScheduler {
	readonly #store: Reference<typeof NudgeStore>;
	readonly #hostOf: () => Pick<Host<PiRoamPrincipal>, "root">;
	#timer: ReturnType<typeof setInterval> | undefined;
	#closed = false;

	constructor(store: Reference<typeof NudgeStore>, hostOf: () => Pick<Host<PiRoamPrincipal>, "root">) {
		this.#store = store;
		this.#hostOf = hostOf;
	}

	start(): void {
		if (this.#timer !== undefined || this.#closed) return;
		this.#timer = setInterval(() => {
			void this.tick().catch((error) => reportError("nudge: scheduler", error));
		}, POLL_MS);
		// It keeps nothing alive: a closing server does not wait for it.
		this.#timer.unref();
	}

	close(): void {
		this.#closed = true;
		if (this.#timer !== undefined) clearInterval(this.#timer);
		this.#timer = undefined;
	}

	/** One pass: every row due now, claimed and sent in order. */
	async tick(): Promise<void> {
		const now = epochNow();
		const { items } = await this.#store.rows.all.page({}, 500, BACKGROUND_CONTEXT);
		for (const { thing, nudge } of items) {
			if (!nudge.enabled || nudge.nextRun === undefined || nudge.nextRun > now) continue;
			await this.fire(thing, nudge.nextRun).catch((error) => reportError(`nudge: firing ${thing}`, error));
		}
	}

	async fire(thing: string, slot: EpochMs): Promise<void> {
		const claimed = await this.#store.fire({ thing: thing as never, slot, by: SCHEDULER_BY }, BACKGROUND_CONTEXT);
		if (!claimed.fired) return;
		try {
			await this.#hostOf().root(
				async (root) =>
					(await root.get(SessionControl, { session: claimed.row.session as SessionId })).send(
						{
							text: claimed.row.prompt,
							author: { kind: "plugin", plugin: nudgePlugin.name, name: "Nudge" },
							// Per nudge and slot: a send is placed once, whatever retries it.
							requestId: `nudge:${thing}:${slot}`,
							whenBusy: "followUp",
						},
						root,
					),
				BACKGROUND_CONTEXT,
			);
		} catch (error) {
			await this.#store
				.markFailed({ thing: thing as never, slot, error: String(error).slice(0, 1_000) }, BACKGROUND_CONTEXT)
				.catch(() => undefined);
		}
	}
}
