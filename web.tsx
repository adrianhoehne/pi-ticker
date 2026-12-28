// The ticker on the page: the kind's title and icon, its one view (config and status, edited with Write), its texts.
import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	RowList,
	SwitchRow,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { TickKind, type TickRow, TickView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TickKind, {
		title: messages.message("kindTitle"),
		icon: ClockIcon,
		views: [
			{ id: TickView, title: messages.message("viewTitle"), area: "main", component: TickPane, read: ["tick"] },
		],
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

/** A ticker: its config and status for a reader, its switch, prompt and Run now for a writer. */
function TickPane({ held }: ThingViewProps<typeof TickKind, ["tick"]>) {
	const row = held.data.tick;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [prompt, setPrompt] = useState(row.prompt);
	useEffect(() => setPrompt(row.prompt), [row.prompt]);
	const status = statusText(row.lastStatus, t);
	return (
		<Stack gap="medium" data-tick-pane="">
			<RowList>
				<ValueRow data={{ "data-tick-target": "" }} label={t("target")} value={row.target} />
				{row.everyMs === undefined ? null : (
					<ValueRow data={{ "data-tick-every": "" }} label={t("everyMs")} value={String(row.everyMs)} />
				)}
				{row.at === undefined ? null : (
					<ValueRow data={{ "data-tick-at": "" }} label={t("at")} value={iso(row.at)} />
				)}
				<SwitchRow
					checked={row.enabled}
					data={{ "data-tick-enabled": "" }}
					disabled={write === undefined || action.pending}
					label={t("enabled")}
					onChange={
						write === undefined ? undefined : (on) => void action.run((ctx) => write.setEnabled({ on }, ctx))
					}
				/>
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
				<ValueRow data={{ "data-tick-status": "" }} label={t("lastStatus")} value={status} />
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
					<Button
						data-tick-run=""
						pending={action.pending}
						onClick={() => void action.run((ctx) => write.runNow({}, ctx))}
					>
						{t("runNow")}
					</Button>
				</RowList>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** An epoch time as an ISO string. */
function iso(at: number): string {
	return new Date(at).toISOString();
}

/** A ticker's last status in the reader's language. */
function statusText(
	status: TickRow["lastStatus"],
	t: (key: "statusIdle" | "statusSuccess" | "statusFailed" | "statusSkipped") => string,
): string {
	switch (status) {
		case "success":
			return t("statusSuccess");
		case "failed":
			return t("statusFailed");
		case "skipped":
			return t("statusSkipped");
		default:
			return t("statusIdle");
	}
}
