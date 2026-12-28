// Reads coverage/lcov.info and fails when a file is below the thresholds or a file that must be covered is missing.
// Usage: node scripts/coverage-check.mjs [coverage/lcov.info]
// Thresholds come from the environment: MIN_LINES (default 100), MIN_BRANCHES (0), MIN_FUNCTIONS (0).
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "coverage/lcov.info";
const minLines = Number(process.env.MIN_LINES ?? 100);
const minBranches = Number(process.env.MIN_BRANCHES ?? 0);
const minFunctions = Number(process.env.MIN_FUNCTIONS ?? 0);

// The files the Node test process loads and must report. Not here: worker.ts (esbuild bundle) and web.tsx (Chromium).
const EXPECTED = [
	"ticker/contract.ts",
	"ticker/messages.ts",
	"ticker/plugin.ts",
	"ticker/server.ts",
	"ticker/store.ts",
	"ticker/time.ts",
	"ticker/wait-step.ts",
];

const pct = (hit, found) => (found === 0 ? 100 : (hit / found) * 100);
const rows = [];
let current;
for (const line of readFileSync(file, "utf8").split("\n")) {
	if (line.startsWith("SF:")) current = { file: line.slice(3), lf: 0, lh: 0, brf: 0, brh: 0, fnf: 0, fnh: 0 };
	else if (current === undefined) continue;
	else if (line.startsWith("LF:")) current.lf = Number(line.slice(3));
	else if (line.startsWith("LH:")) current.lh = Number(line.slice(3));
	else if (line.startsWith("BRF:")) current.brf = Number(line.slice(4));
	else if (line.startsWith("BRH:")) current.brh = Number(line.slice(4));
	else if (line.startsWith("FNF:")) current.fnf = Number(line.slice(4));
	else if (line.startsWith("FNH:")) current.fnh = Number(line.slice(4));
	else if (line.startsWith("end_of_record") && current !== undefined) {
		rows.push(current);
		current = undefined;
	}
}

let failed = false;
let missed = false;
for (const row of rows) {
	const lines = pct(row.lh, row.lf);
	const branches = pct(row.brh, row.brf);
	const functions = pct(row.fnh, row.fnf);
	const ok = lines >= minLines && branches >= minBranches && functions >= minFunctions;
	if (!ok) failed = true;
	console.log(
		`${ok ? "ok  " : "FAIL"} ${row.file}: lines ${lines.toFixed(2)} % (${row.lh}/${row.lf}), ` +
			`branches ${branches.toFixed(2)} % (${row.brh}/${row.brf}), functions ${functions.toFixed(2)} % (${row.fnh}/${row.fnf})`,
	);
}
if (rows.length === 0) {
	console.error(`${file}: no coverage records`);
	process.exit(1);
}
const reported = new Set(rows.map((row) => row.file));
for (const wanted of EXPECTED) {
	if (!reported.has(wanted)) {
		console.error(`FAIL ${wanted}: no coverage record (not loaded by any test?)`);
		missed = true;
	}
}
if (failed) {
	console.error(`below the minimum: lines ${minLines} %, branches ${minBranches} %, functions ${minFunctions} %`);
}
if (failed || missed) process.exit(1);
