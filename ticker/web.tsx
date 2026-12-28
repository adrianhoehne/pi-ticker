// The ticker on the page: the kind's title and icon, its one view (config and status in local time, edited with
// Write), its make form and its texts.
import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, type EpochMs, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	type MakeProps,
	type MakeState,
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
import { formatLocal, minutesOf, parseLocal, parseMinutes } from "./time.ts";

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
 * The "+ New" form: a prompt and either an interval in whole minutes or a one-shot time in local time. Without a form
 * the sheet sends an empty input and the kind's required prompt is refused.
 */
export function TickMake({ onState, prefill }: MakeProps<TickInput>) {
	const { t } = useMessages(messages);
	const [prompt, setPrompt] = useState(prefill?.prompt ?? "");
	const [every, setEvery] = useState(prefill?.everyMs === undefined ? "" : minutesOf(prefill.everyMs));
	const [at, setAt] = useState(prefill?.at === undefined ? "" : formatLocal(prefill.at));
	const state = (): MakeState<TickInput> => {
		if (prompt.trim() === "") return { kind: "missing", line: t("makeMissingPrompt") };
		const hasEvery = every.trim() !== "";
		const hasAt = at.trim() !== "";
		if (hasEvery === hasAt) return { kind: "missing", line: t(hasEvery ? "scheduleBoth" : "scheduleNone") };
		if (hasEvery) {
			const minutes = parseMinutes(every);
			if (minutes === undefined) return { kind: "missing", line: t("makeBadInterval") };
			return { kind: "ready", input: { prompt: prompt.trim(), everyMs: minutes * 60_000 } };
		}
		const atMs = parseLocal(at);
		if (atMs === undefined) return { kind: "missing", line: t("makeBadAt") };
		if (atMs <= Date.now()) return { kind: "missing", line: t("atPast") };
		return { kind: "ready", input: { prompt: prompt.trim(), at: atMs as EpochMs } };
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

/** A ticker: its status for a reader; the switch, the prompt, the schedule and Save for a writer. */
function TickPane({ held }: ThingViewProps<typeof TickKind, ["tick"]>) {
	const row = held.data.tick;
	const write = held.can.write;
	// One action per control: the switch and Save fail, pend and report apart.
	const toggle = useAction(held);
	const save = useAction(held);
	const { t } = useMessages(messages);
	const shownEvery = row.everyMs === undefined ? "" : minutesOf(row.everyMs);
	const shownAt = row.at === undefined ? "" : formatLocal(row.at);
	const [prompt, setPrompt] = useState(row.prompt);
	const [every, setEvery] = useState(shownEvery);
	const [at, setAt] = useState(shownAt);
	const [problem, setProblem] = useState<string | undefined>(undefined);
	useEffect(() => {
		setPrompt(row.prompt);
		setEvery(row.everyMs === undefined ? "" : minutesOf(row.everyMs));
		setAt(row.at === undefined ? "" : formatLocal(row.at));
	}, [row.prompt, row.everyMs, row.at]);

	const saveChanges = () => {
		if (write === undefined) return;
		const change: { prompt?: string; everyMs?: number; at?: EpochMs } = {};
		if (prompt.trim() !== row.prompt) change.prompt = prompt.trim();
		if (every !== shownEvery || at !== shownAt) {
			const hasEvery = every.trim() !== "";
			const hasAt = at.trim() !== "";
			if (hasEvery === hasAt) {
				setProblem(t(hasEvery ? "scheduleBoth" : "scheduleNone"));
				return;
			}
			if (hasEvery) {
				const minutes = parseMinutes(every);
				if (minutes === undefined) {
					setProblem(t("makeBadInterval"));
					return;
				}
				change.everyMs = minutes * 60_000;
			} else {
				const atMs = parseLocal(at);
				if (atMs === undefined) {
					setProblem(t("makeBadAt"));
					return;
				}
				if (atMs <= Date.now()) {
					setProblem(t("atPast"));
					return;
				}
				change.at = atMs as EpochMs;
			}
		}
		if (change.prompt === undefined && change.everyMs === undefined && change.at === undefined) return;
		setProblem(undefined);
		void save.run((ctx) => write.update(change, ctx));
	};

	return (
		<Stack gap="medium" data-tick-pane="">
			<RowList>
				<SwitchRow
					checked={row.enabled}
					data={{ "data-tick-enabled": "" }}
					disabled={write === undefined || toggle.pending}
					label={t("enabled")}
					onChange={
						write === undefined ? undefined : (on) => void toggle.run((ctx) => write.setEnabled({ on }, ctx))
					}
				/>
				<ValueRow
					data={{ "data-tick-next": "" }}
					label={t("nextRun")}
					value={row.nextRun === undefined ? t("none") : formatLocal(row.nextRun)}
				/>
				<ValueRow
					data={{ "data-tick-last": "" }}
					label={t("lastRun")}
					value={row.lastRun === undefined ? t("never") : formatLocal(row.lastRun)}
				/>
				<ValueRow data={{ "data-tick-status": "" }} label={t("lastStatus")} value={statusText(row.lastStatus, t)} />
				<ValueRow data={{ "data-tick-runs": "" }} label={t("runCount")} value={String(row.runCount)} />
			</RowList>
			<ErrorLine text={toggle.error} />
			{write === undefined ? null : (
				<RowList>
					<InputRow data={{ "data-tick-prompt": "" }} label={t("prompt")} onChange={setPrompt} value={prompt} />
					<InputRow data={{ "data-tick-every": "" }} label={t("makeEvery")} onChange={setEvery} value={every} />
					<InputRow data={{ "data-tick-at": "" }} label={t("makeAt")} onChange={setAt} value={at} />
					<Button data-tick-save="" pending={save.pending} onClick={saveChanges}>
						{t("save")}
					</Button>
				</RowList>
			)}
			<ErrorLine text={problem ?? save.error} />
		</Stack>
	);
}

/** A ticker's last status in the reader's language. */
function statusText(status: TickRow["lastStatus"], t: (key: "statusIdle" | "statusFired") => string): string {
	return status === "fired" ? t("statusFired") : t("statusIdle");
}
