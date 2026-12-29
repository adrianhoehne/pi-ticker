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
import { type NudgeInput, NudgeKind, type NudgeRow, NudgeView } from "./contract.ts";
import { messages } from "./messages.ts";
import { formatLocal, minutesOf, parseLocal, parseMinutes } from "./time.ts";

export default defineFacet((_host, self) => {
	thingPage(self, NudgeKind, {
		title: messages.message("kindTitle"),
		icon: BellIcon,
		views: [
			{ id: NudgeView, title: messages.message("viewTitle"), area: "main", component: NudgePane, read: ["nudge"] },
		],
		make: { component: NudgeMake },
	});
	self.contribute(Translations, messages.translations);
});

function BellIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
			<path
				d="M8 1.75A3.75 3.75 0 0 0 4.25 5.5v2.2c0 .55-.2 1.08-.57 1.5L2.9 10.1a.6.6 0 0 0 .45 1h9.3a.6.6 0 0 0 .45-1l-.78-.9a2.25 2.25 0 0 1-.57-1.5V5.5A3.75 3.75 0 0 0 8 1.75Z"
				stroke="currentColor"
				strokeLinejoin="round"
				strokeWidth="1.5"
			/>
			<path d="M6.5 12.5a1.5 1.5 0 0 0 3 0" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
		</svg>
	);
}

export function NudgeMake({ onState, prefill }: MakeProps<NudgeInput>) {
	const { t } = useMessages(messages);
	const [prompt, setPrompt] = useState(prefill?.prompt ?? "");
	const [session, setSession] = useState(prefill?.session ?? "");
	const [every, setEvery] = useState(prefill?.everyMs === undefined ? "" : minutesOf(prefill.everyMs));
	const [at, setAt] = useState(prefill?.at === undefined ? "" : formatLocal(prefill.at));
	useMakeState(onState, (): MakeState<NudgeInput> => {
		if (prompt.trim() === "") return { kind: "missing", line: t("makeMissingPrompt") };
		const hasEvery = every.trim() !== "";
		const hasAt = at.trim() !== "";
		if (hasEvery === hasAt) return { kind: "missing", line: t(hasEvery ? "scheduleBoth" : "scheduleNone") };
		if (hasEvery) {
			const minutes = parseMinutes(every);
			if (minutes === undefined) return { kind: "missing", line: t("makeBadInterval") };
			return {
				kind: "ready",
				input: {
					prompt: prompt.trim(),
					...(session.trim() === "" ? {} : { session: session.trim() }),
					everyMs: minutes * 60_000,
				},
			};
		}
		const atMs = parseLocal(at);
		if (atMs === undefined) return { kind: "missing", line: t("makeBadAt") };
		if (atMs <= Date.now()) return { kind: "missing", line: t("atPast") };
		return {
			kind: "ready",
			input: {
				prompt: prompt.trim(),
				...(session.trim() === "" ? {} : { session: session.trim() }),
				at: atMs as EpochMs,
			},
		};
	}, [prompt, session, every, at, t]);
	return (
		<RowList>
			<InputRow data={{ "data-nudge-make-prompt": "" }} label={t("prompt")} onChange={setPrompt} value={prompt} />
			<InputRow
				data={{ "data-nudge-make-session": "" }}
				label={t("makeSession")}
				onChange={setSession}
				value={session}
			/>
			<InputRow data={{ "data-nudge-make-every": "" }} label={t("makeEvery")} onChange={setEvery} value={every} />
			<InputRow data={{ "data-nudge-make-at": "" }} label={t("makeAt")} onChange={setAt} value={at} />
		</RowList>
	);
}

function NudgePane({ held }: ThingViewProps<typeof NudgeKind, ["nudge"]>) {
	const row = held.data.nudge;
	const write = held.can.write;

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
		<Stack gap="medium" data-nudge-pane="">
			<RowList>
				<SwitchRow
					checked={row.enabled}
					data={{ "data-nudge-enabled": "" }}
					disabled={write === undefined || toggle.pending}
					label={t("enabled")}
					onChange={
						write === undefined ? undefined : (on) => void toggle.run((ctx) => write.setEnabled({ on }, ctx))
					}
				/>
				<ValueRow data={{ "data-nudge-target": "" }} label={t("target")} value={row.session} />
				<ValueRow
					data={{ "data-nudge-next": "" }}
					label={t("nextRun")}
					value={row.nextRun === undefined ? t("none") : formatLocal(row.nextRun)}
				/>
				<ValueRow
					data={{ "data-nudge-last": "" }}
					label={t("lastRun")}
					value={row.lastRun === undefined ? t("never") : formatLocal(row.lastRun)}
				/>
				<ValueRow
					data={{ "data-nudge-status": "" }}
					label={t("lastStatus")}
					value={statusText(row.lastStatus, t)}
				/>
				<ValueRow data={{ "data-nudge-runs": "" }} label={t("runCount")} value={String(row.runCount)} />
			</RowList>
			<ErrorLine text={toggle.error} />
			{write === undefined ? null : (
				<RowList>
					<InputRow data={{ "data-nudge-prompt": "" }} label={t("prompt")} onChange={setPrompt} value={prompt} />
					<InputRow data={{ "data-nudge-every": "" }} label={t("makeEvery")} onChange={setEvery} value={every} />
					<InputRow data={{ "data-nudge-at": "" }} label={t("makeAt")} onChange={setAt} value={at} />
					<Button data-nudge-save="" pending={save.pending} onClick={saveChanges}>
						{t("save")}
					</Button>
				</RowList>
			)}
			<ErrorLine text={problem ?? save.error} />
			{row.lastError === undefined ? null : <ErrorLine text={`${t("lastError")}: ${row.lastError}`} />}
		</Stack>
	);
}

function statusText(
	status: NudgeRow["lastStatus"],
	t: (key: "statusIdle" | "statusSent" | "statusFailed") => string,
): string {
	return status === "sent" ? t("statusSent") : status === "failed" ? t("statusFailed") : t("statusIdle");
}
