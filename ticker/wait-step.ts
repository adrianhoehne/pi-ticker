// What a waiting call does next with the ticker's row, kept apart from the worker so it is tested without one.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { TickRow } from "./contract.ts";

/** How long a parked wait sleeps before it reads the ticker again: a change reaches it within this. */
export const REREAD_MS = 60_000;

/** The next step of a waiting call. */
export type WaitStep =
	| { readonly kind: "off" }
	| { readonly kind: "claim"; readonly slot: EpochMs }
	| { readonly kind: "park"; readonly slot: EpochMs; readonly until: EpochMs };

/**
 * The next step of `wait` for `row`, the slot the call parked for (`parked`: none on a fresh call) and `now`. It
 * parks only while the ticker is on, holds that very slot and the slot lies in the future — in bounded steps, so a
 * stop or a moved schedule wakes it within `REREAD_MS`. Anything else goes to `claim`, which decides (replay, off,
 * taken, stale): a stopped ticker answers off, a moved schedule answers stale and the call reads the row again.
 */
export function waitStep(row: TickRow, parked: EpochMs | undefined, now: EpochMs): WaitStep {
	const slot = parked ?? (row.enabled ? row.nextRun : undefined);
	if (slot === undefined) return { kind: "off" };
	if (row.enabled && row.nextRun === slot && slot > now) {
		return { kind: "park", slot, until: Math.min(slot, (now + REREAD_MS) as EpochMs) as EpochMs };
	}
	return { kind: "claim", slot };
}
