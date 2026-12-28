// The ticker on the page: the kind's title and icon, its one view (config and status, edited with Write), its texts.
import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, type EpochMs, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	type MakeProps,
	RowList,
	SwitchRow,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type TickInput, TickKind, type TickRow, TickView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TickKind, {
		title: messages.message("kindTitle"),
		icon: ClockIcon,
		views: [
			{ id: TickView, title: messages.message("viewTitle"), area: "main", component: TickPane, read: ["tick"] },
		],
		make: { component: TickMake },
	});
	self.contribute(Translations, messages.translations);
});

/** A clock mark of the page's own (the icon set leaves the ticker without one). */
function ClockIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
			<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
			<path d="M8 4.5V8l2.25 1.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
		</svg>
	);
}

/**
 * The "+ New" form: a prompt and either an interval in minutes or a one-shot time. Without it the sheet sends an
 * empty input and the kind's required prompt is refused ("missing").
 */
function TickMake({ onState, prefill }: MakeProps<TickInput>) {
	const { t } = useMessages(messages);
	const [prompt, setPrompt] = useState(prefill?.prompt ?? "");
	const [every, setEvery] = useState(
		prefill?.everyMs === undefined ? "" : String(Math.round(prefill.everyMs / 60_000)),
	);
	const [at, setAt] = useState(prefill?.at === undefined ? "" : iso(prefill.at));
	const state = () => {
		if (prompt.trim() === "") return { kind: "missing", line: t("makeMissingPrompt") } as const;
		const hasEvery = every.trim() !== "";
		const hasAt = at.trim() !== "";
		if (hasEvery === hasAt) {
			return { kind: "missing", line: t(hasEvery ? "scheduleBoth" : "scheduleNone") } as const;
		}
		if (hasEvery) {
			const minutes = Number(every);
			if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43_200) {
				return { kind: "missing", line: t("makeBadInterval") } as const;
			}
			return { kind: "ready", input: { prompt: prompt.trim(), everyMs: minutes * 60_000 } } as const;
		}
		const atMs = Date.parse(at);
		if (Number.isNaN(atMs) || atMs <= Date.now()) return { kind: "missing", line: t("atPast") } as const;
		return { kind: "ready", input: { prompt: prompt.trim(), at: atMs as EpochMs } } as const;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: `state` reads only these fields and `t`.
	useMakeState(onState, state, [prompt, every, at, t]);
	return (
		<RowList>
			<InputRow data={{ "data-tick-make-prompt": "" }} label={t("prompt")} onChange={setPrompt} value={prompt} />
			<InputRow data={{ "data-tick-make-every": "" }} label={t("makeEvery")} onChange={setEvery} value={every} />
			<InputRow data={{ "data-tick-make-at": "" }} label={t("makeAt")} onChange={setAt} value={at} />
		</RowList>
	);
}

/** A ticker: its config and status for a reader, its switch and prompt for a writer. */
function TickPane({ held }: ThingViewProps<typeof TickKind, ["tick"]>) {
	const row = held.data.tick;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [prompt, setPrompt] = useState(row.prompt);
	useEffect(() => setPrompt(row.prompt), [row.prompt]);
	return (
		<Stack gap="medium" data-tick-pane="">
			<RowList>
				<SwitchRow
					checked={row.enabled}
					data={{ "data-tick-enabled": "" }}
					disabled={write === undefined || action.pending}
					label={t("enabled")}
					onChange={
						write === undefined ? undefined : (on) => void action.run((ctx) => write.setEnabled({ on }, ctx))
					}
				/>
				{row.everyMs === undefined ? null : (
					<ValueRow data={{ "data-tick-every": "" }} label={t("everyMs")} value={String(row.everyMs)} />
				)}
				{row.at === undefined ? null : (
					<ValueRow data={{ "data-tick-at": "" }} label={t("at")} value={iso(row.at)} />
				)}
				<ValueRow
					data={{ "data-tick-next": "" }}
					label={t("nextRun")}
					value={row.nextRun === undefined ? t("none") : iso(row.nextRun)}
				/>
				<ValueRow
					data={{ "data-tick-last": "" }}
					label={t("lastRun")}
					value={row.lastRun === undefined ? t("never") : iso(row.lastRun)}
				/>
				<ValueRow data={{ "data-tick-status": "" }} label={t("lastStatus")} value={statusText(row.lastStatus, t)} />
				<ValueRow data={{ "data-tick-error": "" }} label={t("lastError")} value={row.lastError ?? t("none")} />
				<ValueRow data={{ "data-tick-runs": "" }} label={t("runCount")} value={String(row.runCount)} />
			</RowList>
			{write === undefined ? null : (
				<RowList>
					<InputRow data={{ "data-tick-prompt": "" }} label={t("prompt")} onChange={setPrompt} value={prompt} />
					<Button
						data-tick-save=""
						pending={action.pending}
						onClick={() => void action.run((ctx) => write.update({ prompt }, ctx))}
					>
						{t("save")}
					</Button>
				</RowList>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** An epoch time as an ISO string. */
function iso(at: number): string {
	return new Date(at).toISOString().slice(0, 16).replace("T", " ");
}

/** A ticker's last status in the reader's language. */
function statusText(
	status: TickRow["lastStatus"],
	t: (key: "statusIdle" | "statusFired" | "statusFailed") => string,
): string {
	switch (status) {
		case "fired":
			return t("statusFired");
		case "failed":
			return t("statusFailed");
		default:
			return t("statusIdle");
	}
}
