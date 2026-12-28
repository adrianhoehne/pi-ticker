// How the ticker's times and intervals are written and read for people: local wall-clock time ("YYYY-MM-DD HH:MM")
// and whole minutes. Shared by the pane and the make form.

/** Two digits, zero-padded. */
function two(n: number): string {
	return String(n).padStart(2, "0");
}

/** A moment as local wall-clock time, `YYYY-MM-DD HH:MM`. */
export function formatLocal(at: number): string {
	const d = new Date(at);
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Reads local wall-clock time `YYYY-MM-DD HH:MM` (a `T` between date and time works too); `undefined` for anything
 * else, or for a date that does not exist.
 */
export function parseLocal(text: string): number | undefined {
	const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
	if (match === null) return undefined;
	const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
	const date = new Date(year, month - 1, day, hour, minute);
	if (
		date.getFullYear() !== year ||
		date.getMonth() !== month - 1 ||
		date.getDate() !== day ||
		date.getHours() !== hour ||
		date.getMinutes() !== minute
	) {
		return undefined;
	}
	return date.getTime();
}

/** Whole minutes from 1 to 43200 (30 days) from the form's text; `undefined` for anything else. */
export function parseMinutes(text: string): number | undefined {
	const trimmed = text.trim();
	if (!/^\d+$/.test(trimmed)) return undefined;
	const minutes = Number(trimmed);
	return minutes >= 1 && minutes <= 43_200 ? minutes : undefined;
}

/** An interval in milliseconds as the minutes the form shows: whole minutes, or up to two decimals. */
export function minutesOf(ms: number): string {
	return String(Math.round(ms / 600) / 100);
}
