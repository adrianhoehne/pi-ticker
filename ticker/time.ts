function two(n: number): string {
	return String(n).padStart(2, "0");
}

export function formatLocal(at: number): string {
	const d = new Date(at);
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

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

export function parseMinutes(text: string): number | undefined {
	const trimmed = text.trim();
	if (!/^\d+$/.test(trimmed)) return undefined;
	const minutes = Number(trimmed);
	return minutes >= 1 && minutes <= 43_200 ? minutes : undefined;
}

export function minutesOf(ms: number): string {
	return String(Math.round(ms / 600) / 100);
}
