import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { TickRow } from "./contract.ts";

export const REREAD_MS = 60_000;

export type WaitStep =
	| { readonly kind: "off" }
	| { readonly kind: "claim"; readonly slot: EpochMs }
	| { readonly kind: "park"; readonly slot: EpochMs; readonly until: EpochMs };

export function waitStep(row: TickRow, parked: EpochMs | undefined, now: EpochMs): WaitStep {
	const slot = parked ?? (row.enabled ? row.nextRun : undefined);
	if (slot === undefined) return { kind: "off" };
	if (row.enabled && row.nextRun === slot && slot > now) {
		return { kind: "park", slot, until: Math.min(slot, (now + REREAD_MS) as EpochMs) as EpochMs };
	}
	return { kind: "claim", slot };
}
