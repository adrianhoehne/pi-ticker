---
status: active
description: The Pi Roam ticker plugin as built (0.2.1): a ticker thing in a session, a wait tool that parks the agent until the ticker's next run, its guarded slot claim, its store, pane and make form.
---

# 01 — Ticker plugin

A ticker gives a session's agent a prompt on a schedule. One ticker is one thing (`ticker.tick`) in a
session. The agent parks on a tool call until the ticker's next run, claims that slot, does the prompt in
its own session, and parks again. The plugin is generic: nothing in it names a project, a host or a
command.

## Scope (0.2.1)

In:

- Kind `ticker.tick`: prompt, interval or one-shot time, on/off, next run, last run, status, run count.
- Store with one row per ticker; the kind's state derives from it.
- Agent tools `make`, `show`, `update`, `set-enabled`, `wait`; `wait` parks until `nextRun`.
- A prompt section telling the agent to call `wait` at the end of its turn.
- Pane: status, switch, and editing of prompt and schedule in local time.
- Make form for "+ New" (prompt, interval in minutes, or one-shot time).

Out: cron expressions, retry before the next slot, a guard before the model call, webhook triggers, a
transcript entry of its own, waking another session, project or Global tickers.

## Names and layout

| Name | Value |
| --- | --- |
| Plugin | `ticker` (kind `ticker.tick`, view `ticker.ticker`) |
| Store | `ticker.store` (contract v2), table `jobs` (v2) |
| Tools | `ticker__tick__make`, `__show`, `__update`, `__set_enabled`, `__wait` |
| Files | `ticker/` (plugin), `ticker/test/`, `scripts/coverage-check.mjs`, `.github/workflows/ci.yml` |

The plugin lives in `ticker/`, listed in the repository's `package.json` `chord.plugins`; `node_modules`
is at the repository root. On Pi Roam 1.12.0 a plugin at its repository root with its own `node_modules`
cannot import built-in contracts in its own tests ("outside the plugin's root",
[earendil-works/pi#13753](https://github.com/earendil-works/pi/issues/13753)); the layout avoids that
until the fix ships.

## Kind `ticker.tick` (version 2)

A content kind made in a session (`make: { atLeast: editor }`). State is one value per thing (`{ tick:
TickRow }`), derived from the store row with `liveQuery` and `derive`.

```ts
TickRow = { prompt: 1..8000 chars, everyMs?: 60000..2592000000, at?: EpochMs,
            enabled, nextRun?, lastRun?, lastStatus: "idle" | "fired", runCount }
TickInput = { prompt, everyMs?, at?, enabled? }
ClaimResult = { fired: bool, why: "fired" | "replay" | "taken" | "stale" | "notDue" | "off", row }
```

Ticks: `read` (Viewer) gives `tick`; `write` (Participant) gives `read`, `update`, `setEnabled`, `claim`.

Methods:

- `update({ prompt?, everyMs?, at? })` — partial. Sets the schedule (one clears the other) and recomputes
  `nextRun`: interval from now, one-shot at `at`. Refuses both, and a past one-shot.
- `setEnabled({ on })` — off clears `nextRun`; on recomputes it as `update` does (a past one-shot is refused).
- `claim({ slot, by })` — the compare-and-set of one due slot (see below).

The schedule is checked whether the ticker is on or off: a make or update with neither interval nor time,
with both, or with a past one-shot is refused in every case.

The version-1 base keeps the row exactly as 0.1.0 shipped it (`TickRowV1`: `failed` and `lastError`
declared); version 2 changes `state` and the two results to `TickRow`. The table's v2 step also maps a
`lastStatus` of `"failed"` to `"idle"` (no code path wrote it).

### Claiming a slot

`claim` is the one write that fires. Given the row, `slot` and the caller `by`:

1. `lastSlot === slot` → the caller that claimed it (`lastClaim === by`) gets `{ fired: true, why:
   "replay" }` without a second run (a call that woke and restarted); any other caller gets `{ fired:
   false, why: "taken" }`.
2. Not enabled or no `nextRun` → `off`.
3. `nextRun !== slot` → `stale` (the schedule moved on).
4. `nextRun > now` → `notDue`.
5. Otherwise `fired`: `lastRun = now`, `lastStatus = "fired"`, `runCount + 1`, `lastSlot = slot`,
   `lastClaim = by`, and `nextRun = now + everyMs` (interval) or none and `enabled = false` (one-shot).

One slot fires once. A refusal writes nothing.

## Store (contract v2, table v2)

`ticker.store`: `rows.one({ thing })`, `rows.all()`, `schedule`, `patch`, `setEnabled`, `claim`, `drop`. Its
version-1 base declares the 0.1.0 row (`TickRowV1`) and v2 narrows the three results to `TickRow`; `rows` keeps the
v1 row schema (a superset of what the store answers).
Table `jobs` v2: `thing` (key), `prompt`, `everyMs?`, `at?`, `enabled`, `nextRun?`, `lastRun?`,
`lastStatus`, `runCount`, `lastSlot?`, `lastClaim?`.

`lastError` was dropped in v2 (no code path wrote it). The table is `evolveTable(JobsV1, …)`: v1 stays
the history's base and an old store migrates when the object activates. The store contract is
`evolve(TickerStoreV1, …)` (`fire` removed, `claim` added); the kind is
`TickKindV1.evolve(… .state("tick", TickRow).result("update", TickRow).result("setEnabled", TickRow).removeMethod("tickFire").addMethod("claim", …).changeTick("write", …))`.

`deleted` drops the row. It runs right after the remove commits; `drop` is safe to repeat.

## Worker: tools and prompt

`thingTools(self, TickKind, …)` with the prompt section contributed to `HarnessPlugins`
(`name: ticker.id("guide")`, section `ticker`), which tells the agent to call
`ticker__tick__wait({ tick })` at the end of its turn for every ticker of its session that is on, and what
`due: true` and `due: false` mean. The section renders only where the wait tool is offered (the main
conversation): a subagent, which never gets `wait` (`scope: "main"`), is not told to call it.

| Tool | Parameters | Notes |
| --- | --- | --- |
| `make` | `name`, `prompt`, `everyMs?`, `at?`, `enabled?` | In the agent's own session (`makeAsAgents(here, undefined, …)`). Answers `{ tick }`. |
| `show` | `tick` | The row. `replay: "safe"`. |
| `update` | `tick`, `prompt?`, `everyMs?`, `at?` | Partial. |
| `set-enabled` | `tick`, `on` | Installed as `ticker__tick__set_enabled`. |
| `wait` | `tick` | `scope: "main"`, `replay: "safe"`. Answers `{ due, tick, row }`. |

`wait` in detail:

- It opens the ticker with `getThingWith(TickKind, tick, "write", ctx)`: a viewer's call is refused before
  it parks.
- `api.now()` is the harness clock. `by` is `${conversationId}:${callId}`; the park's `checkpoint`
  carries `{ slot }`.
- `waitStep(row, parked, now)` (`ticker/wait-step.ts`, pure, tested) decides each attempt: a fresh call
  takes `slot = row.nextRun` (only while on), a replay the checkpointed slot. The call parks (with
  checkpoint `{ slot }`) only while the ticker is on, still holds that very slot, and the slot lies in the
  future — in bounded steps: `{ kind: "sleep", until: min(slot, now + 60 s), checkpoint: { slot } }`.
  Anything else goes to `claim` with that slot: off → `off`, a moved schedule → `stale`, a due slot →
  `fired`/`replay`. So a stop or a re-enable reaches a waiting call within 60 s, and a moved schedule
  follows its new slot. A parked call re-reads the row at every wake (the bounded park does not sit on a
  stale deadline).
- `fired` or `replay` → `due: true`; `off` or `taken` → `due: false`; `stale` → read the row again
  without the old checkpoint (three attempts, then `due: false`); `notDue` (clock skew between the
  harness and the store) → park until the slot or `now + 5 s`.

Two concurrent `wait`s on one slot: one gets `due: true`, the other `due: false` (`taken`).

## Page

- `thingPage(self, TickKind, { title: "Ticker", icon: ClockIcon, views: [TickView (area "main")], make: {
  component: TickMake } })`.
- Pane (`TickPane`): switch, next run, last run, status, run count; with Write: prompt, interval in
  minutes, one-shot time, Save. One `useAction` per control (switch, Save), each with its own error line.
  A local problem line for invalid schedule input. Saving sends only what changed (dirty fields); the
  interval is only rewritten when its text changed, so a fractional interval set by a tool survives a
  prompt edit.
- Make form (`TickMake`): prompt, interval in minutes (whole minutes 1..43200) or one-shot time; holds
  Make with a line until valid. `useMakeState` reports ready/missing.
- Times are local wall-clock time `YYYY-MM-DD HH:MM` (`ticker/time.ts`: `formatLocal`, `parseLocal`,
  `parseMinutes`, `minutesOf`). The helpers are tested in `Europe/Berlin` (the bug is invisible in UTC).
- Texts in `messages.ts`, English and German, same keys.

## Limits

- A ticker wakes its own session's agent; a plugin outside Pi Roam cannot put an input into another
  session in 1.12 (`/v1/sessions` is a built-in plugin's contract).
- No parked `wait`, no tick: the agent must call `wait`; a ticker switched off and on again stays silent
  until someone talks to the session.
- A waiting ticker keeps a worker process up until `nextRun`.
- Schedule changes and a stop reach a parked `wait` within 60 s (`REREAD_MS`).
- A ticker in a project or Global is inherited by the sessions below; the first agent that waits on it
  fires it in its own session. The tools make tickers only in the session.
- One-shot: fires once, switches off. No retry, no cron, no guard before the model call, no transcript
  entry of its own.

## Security

- `write` and `claim` need Participant at the ticker's place; a session's own agent is Editor of it.
- Because a ticker lives in the session it wakes, whoever may write it is a participant of that session
  (single-owner Pi accepted).
- `wait` needs `write`: a reader is refused before it parks.

## Tests

`npm test` (Node 26): 36 cases.

| File | Proves |
| --- | --- |
| `test/schedule.test.ts` | `nextRunOf`: interval from now, one-shot at its time, off never; refuses neither, both and a past one-shot even while off |
| `test/claim.test.ts` | `decideClaim`: interval and one-shot fire, replay, taken, off, notDue, stale, one-shot stays armed on a refused claim |
| `test/wait-step.test.ts` | `waitStep`: park bounded for a fresh and a parked call, claim when due, off, a stop or a moved schedule goes to claim |
| `test/server.test.ts` | kind server: make/derive, validations, update, enable/disable, claim wiring (due one-shot, replay, taken, off, stale, notDue), viewer has no write methods, deletion drops the row, double drop safe |
| `test/tools.test.ts` | script through code mode: make/show/update/set-enabled, `wait` on an off ticker (`due: false`), park + wake (`due: true`), two concurrent waits on one slot, viewer's `wait` refused before parking |
| `test/time.test.ts` | local formatting and parsing, whole minutes, in Europe/Berlin |

`npm run test:page` (Chromium): 4 cases in `test/tick-pane.test.tsx` — pane in local time and no edit
controls for a Viewer; Save and switch reach the server with the right calls; a refused Save shows the
error line; the make form holds Make and validates.

Coverage (`npm run coverage`, `scripts/coverage-check.mjs`): `contract.ts`, `messages.ts`, `plugin.ts`,
`server.ts`, `store.ts`, `time.ts`, `wait-step.ts` at 100 % lines; branches 90.68 %, functions 97.92 %.
`worker.ts` (esbuild bundle) and `web.tsx` (Chromium) are not instrumented. The gate fails on a threshold
or on an expected file missing from lcov.

## Findings

- A third-party plugin's facets import only `/v1`, `/v1/server`, `/v1/worker`, `/v1/web` (host packages).
- In a plugin's own tests on 1.12.0, importing a built-in contract from the plugin's `node_modules` is
  refused ([#13690](https://github.com/earendil-works/pi/issues/13690),
  [#13753](https://github.com/earendil-works/pi/issues/13753), auto-closed, fix not released). On a
  running Pi the import works; the layout in this repository avoids the test problem.
- `SessionControl` (`/v1/sessions`) is not available to third-party facets; the design was changed from
  a server clock sending into a target session to the parked `wait` in the ticker's own session.
- The harness docs the code follows: `thingTools`, `getThingWith(..., "write", ctx)`, `scope: "main"`,
  Durable's `ToolPark` with `checkpoint`, `api.now()`, `api.checkpoint`, `replay: "safe"`, `evolve` and
  `evolveTable` (docs/data.md), `agentKind` for listing.
