---
status: proposed
description: A generic Pi Roam ticker plugin (Stufe 1): ticker things a session's agent manages with CRUD tools, a server-side clock that wakes a target session with a prompt, and a pane view in the session showing config and status.
---

# 01 — Ticker plugin (Stufe 1)

A ticker wakes a session's agent on a schedule with a prompt. One ticker is one
thing (`ticker.tick`). The plugin is generic: nothing in it names a project, a
host, or an SSH command.

## Scope

In Stufe 1:

- A thing kind whose things are tickers: target session, prompt, interval or
  one-shot time, on/off.
- A server-side clock that fires due tickers by sending an input to the target
  session (`SessionControl.send`).
- Agent tools for CRUD: `make`, `show`, `update`, `set_enabled`, `run_now`,
  `remove`.
- A page: the ticker's own view in a session pane, opened from the chat's
  "+ New" list. The view shows config and status and edits config.

Not in Stufe 1 (Stufe 2): cron expressions, a transcript entry renderer, a
guard before the model call, webhook triggers, retry before the next slot, a
`whenBusy` choice, a separate list of all tickers.

## Names and layout

| Name | Value |
| --- | --- |
| Plugin | `ticker` (placeholder until published; not `adrian.*`, not `pi.*`) |
| Kind | `ticker.tick` (short `tick`), content kind (no `configuration: true`) |
| Store | `ticker.store` (`tickerPlugin.local("store", …)`) |
| View | `tickerPlugin.view("ticker")` |
| Agent tools | `ticker__tick__make`, `__show`, `__update`, `__set_enabled`, `__run_now`, `__remove` |

Files:

```text
plugin.ts        tickerPlugin = plugin("ticker")
messages.ts      en/de texts
contract.ts      TickKind, TickRow, view id
store.ts         TickStore (table + named queries + methods)
server.ts        thingServer for TickKind, TickClock, `deleted`
clock.ts         TickClock (timer loop, injectable now/sleep) — testable
worker.ts        thingTools for TickKind
web.tsx          thingPage, Translations
tick-pane.tsx    the ticker's view component
test/            server, clock, tools, page tests
```

## Kind: `ticker.tick`

A content kind, like a document or a counter. It shows in the chat's "+ New"
list and opens in a session pane on the right. It is made where an Editor may
(`make: { atLeast: editor }`). `placeAtLeast` stays at its default. `override`
stays additive: several tickers per place.

State is one value per thing (`thingValue`, `thingServer`'s `values`), served as
the kind's one state member `tick`:

```ts
const TickRow = obj({
  target: SessionId,          // the session whose main agent is woken
  prompt: str(),              // 1..8000 characters
  everyMs: opt(int({ min: 60_000, max: 2_592_000_000 })), // interval, 1 min .. 30 days
  at: opt(EpochMs),           // one-shot time; exactly one of everyMs/at is set
  enabled: bool(),
  nextRun: opt(EpochMs),      // null: off, or a spent one-shot
  lastRun: opt(EpochMs),      // null: never ran
  lastStatus: oneOf("idle", "success", "failed", "skipped"),
  lastError: opt(str()),      // the refusal's words, cleared on success
  runCount: int({ min: 0 }),
});
```

Ticks:

| Tick | At least | Gives |
| --- | --- | --- |
| `read` (label "Read"/"Lesen") | viewer | `tick` |
| `write` (label "Write"/"Ändern") | participant | `read`, `update`, `setEnabled`, `runNow` |

Methods (implemented on the server, served through `thingServer`):

- `update({ name?, target?, prompt?, everyMs?, at?, enabled? })` → `TickRow`.
  Partial; names only what changes. Recomputes `nextRun` only when the schedule
  changes or a disabled ticker turns on: interval → `now + everyMs`; one-shot →
  the given `at`.
- `setEnabled({ on })` → `TickRow`. Turning off sets `nextRun: null`. Turning on
  recomputes `nextRun` as `update` does; refused when a one-shot's `at` is in
  the past.
- `runNow()` → `TickRow`. Fires the ticker immediately (one send). Does not
  change `nextRun`. Works while disabled.

`deleted(thing, ctx)` removes the ticker's store row. It must be safe to run
twice (the docs say the things layer may retry `deleted`).

The kind's `state` in the contract declares `tick: TickRow`, so the page reads
it as `held.data.tick` with the `read` tick.

## Store: `ticker.store`

The store is the single source of truth for the clock. It holds one table,
keyed by the ticker's thing:

```ts
const Jobs = tickerPlugin.table("jobs", {
  version: 1,
  columns: {
    thing: ThingId,
    target: SessionId,
    prompt: str(),
    everyMs: opt(int()),
    at: opt(EpochMs),
    enabled: bool(),
    nextRun: opt(EpochMs),
    lastRun: opt(EpochMs),
    lastStatus: str(),
    lastError: opt(str()),
    runCount: int(),
  },
  key: ["thing"],
});
```

Named queries (`params: obj({})` unless noted):

- `ofThing({ thing })` → one row.
- `all()` → every row, ordered by `nextRun` (nulls last), then `thing`.
- `soonest()` → the first row with `enabled` and `nextRun` set, by `nextRun`.

Methods:

- `schedule({ thing, target, prompt, everyMs, at, enabled, nextRun })` — upsert
  from a make.
- `patch({ thing, name?, target?, prompt?, everyMs?, at?, enabled, nextRun,
  lastStatus, lastError })` — upsert from `update` and `setEnabled`.
- `record({ thing, lastRun, lastStatus, lastError, runCount, nextRun, enabled?,
  at? })` — writes one fire's outcome; writes only what it names.
- `drop({ thing })` — delete the row.

The store checks no caller: the things layer admits callers, and the clock runs
as the server.

**Keeping state and store in step.** Every write goes through one server method
that writes the state value and the store row in this order: store row first,
then state value. The clock reads only the store; the page reads only the
state. A crash between the two writes leaves the page one edit behind until
the next edit or fire; the clock keeps firing with the newest committed store
row. Every change and every fire rewrites both.

## Clock: `TickClock` (`clock.ts`)

One clock object per server. Opened by the server facet with `self.open(start,
close)`; no module-level timer.

```ts
interface ClockDeps {
  now: () => EpochMs;            // default epochNow; tests inject a fixed clock
  sleep: (ms: number, ctx: Ctx) => Promise<void>; // default timers/promises sleep; injectable
  fire: (job: Job) => Promise<FireOutcome>;        // prod: SessionControl.send
}
```

Loop:

1. Read `soonest()`.
2. No due row: sleep 60 s, repeat (the bounded re-read picks up new tickers).
3. Next due at `nextRun`: sleep `max(0, nextRun - now())`, repeat.
4. Rows with `nextRun <= now()`: fire each, one at a time, in `nextRun` order.

Firing one row:

- `requestId = "ticker:" + thing + ":" + nextRun` (the due slot, stable across a
  restart) — a repeated fire for the same slot is delivered once.
- `SessionControl({ session: target }).send({ text: prompt, author: { kind:
  "plugin", plugin: "ticker", name: "Ticker" }, requestId, whenBusy:
  "followUp" })`.
- Success: `lastRun = now()`, `lastStatus = "success"`, `lastError = null`,
  `runCount + 1`. Interval row: `nextRun = now() + everyMs`. One-shot:
  `nextRun = null`, `enabled = false`.
- Refusal because the target session's work ended (archived, removed): record
  `lastStatus = "failed"`, `lastError = <message>`, `runCount + 1`, `lastRun =
  now()`, `nextRun = null`, `enabled = false` (the ticker turns itself off).
- Any other refusal (adapter, provider, transport): record `lastStatus =
  "failed"`, `lastError = <message>`, `runCount + 1`, `lastRun = now()`, and
  keep the schedule (next slot, no retry before it).
- `runNow` uses `requestId = "ticker:" + thing + ":now:" + now()` and writes the
  same record fields without changing `nextRun`.

**Catch-up after downtime.** The clock sends only on a slot it reaches on time.
Suppose the server was down for 2 hours and the ticker runs every 30 minutes:

- Interval ticker: on start, the missed slots do not fire. The ticker records
  `lastStatus = "skipped"` and sets `nextRun = now() + everyMs`. So one prompt
  is skipped, not four sent in a burst.
- One-shot ticker: a missed time fires once late, then turns off.

## Agent tools (`worker.ts`)

`thingTools(self, TickKind, { description, tools: ({ here }) => [...] })`.
Tools are behind code mode. Each resolves the ticker with `getThingWith(TickKind,
tick, "write", ctx)`; a make uses `makeAsAgents(here, workspace, TickKind, { name,
input }, ctx)`.

| Tool | Parameters | Answers | Notes |
| --- | --- | --- | --- |
| `make` | `workspace?`, `name`, `target`, `prompt`, `everyMs?`, `at?`, `enabled?` | `{ tick }` | Default place: the agent's session (`here.session`). A project or Global needs Editor there. |
| `show` | `tick` | `TickRow` | Config plus status. |
| `update` | `tick`, then any of `name?`, `target?`, `prompt?`, `everyMs?`, `at?` | `TickRow` | Partial; same checks as `make`. |
| `set_enabled` | `tick`, `on` | `TickRow` | Refused when enabling a past one-shot. |
| `run_now` | `tick` | `TickRow` | Fires now; works while disabled. |
| `remove` | `tick` | `{ removed: true }` | Removes the thing where it lives (`removeThing` as the agents, needs Move there). |

Descriptions name where each id comes from: `target` and `tick` from
`pi__things__workspace__workspaces` / `…__things({ kind: "ticker__tick" })` or a
make's answer. No list tool: the agent lists with
`pi__things__workspace__things({ kind: "ticker__tick" })`.

## Page (`web.tsx`)

- `thingPage(self, TickKind, { title, icon, views: [{ id: TickerView, title,
  area: "main", component: TickPane, read: ["tick"] }] })`. The kind is content,
  so "+ New" in the chat lists it and the view opens in a pane beside the chat,
  as a board, document or widget does.
- `TickPane` shows the config fields (editable with Write, read-only otherwise)
  and the status lines (next run, last run, status, error, run count). Controls
  each need their tick; a failure shows in an `ErrorLine`.
- **Delete:** the user deletes the ticker with the standard thing management,
  not with a button of this plugin. Delete sits in the mention row sheet, in the
  session frame's Things list, and in the ticker's Settings face (Manage →
  Delete, `removeThing` with a confirm), for a reader with Move at the ticker's
  place. Agents delete with the `remove` tool.
- Texts in `messages.ts`, English and German.

## Error cases

| Case | Answer |
| --- | --- |
| Neither `everyMs` nor `at`, or both | invalid: name which to give |
| `everyMs` outside 60 000..2 592 000 000 | invalid |
| `at` in the past at make or update | invalid |
| `prompt` empty or over 8000 characters | invalid |
| `target` is not a readable, live session | refused, naming the session |
| `setEnabled(true)` on a past one-shot | refused |
| Fire: target archived or removed | record failure, disable the ticker |
| Fire: any other refusal | record failure, keep the schedule |
| Fire: ticker deleted mid-fire | `drop` is idempotent; nothing written back |
| `deleted` runs twice | second run is a no-op |

## Security

- `make` and `write` need Editor/Participant at the ticker's place. A session's
  own agent is Editor of its session, so it can create and manage tickers in
  its own session. Project or Global tickers need Editor there.
- The server sends as the server. Whoever may make a ticker can wake any
  session, without Send in that session. Accepted for a single-owner Pi. A
  shared Pi needs `make: { atLeast: admin }` or a fixed target (Stufe 2).

## Testing

Time and sending are injected; no test waits on wall-clock time or a real model.

| File | Case | Proves |
| --- | --- | --- |
| `test/server.test.ts` | "make writes state and store row" | both agree after `make` |
| | "make refuses neither/both schedule, bad bounds, past one-shot, archived target" | every make validation |
| | "update rewrites schedule and recomputes nextRun" | interval and one-shot rules |
| | "set_enabled off clears nextRun, on recomputes it" | enable rules |
| | "deleted drops the store row and runs twice safely" | cleanup |
| `test/clock.test.ts` | "fires a due interval ticker once with a stable requestId" | send shape, slot id |
| | "advances nextRun by everyMs and counts the run" | record fields |
| | "one-shot fires once then turns off" | one-shot end state |
| | "archived target turns the ticker off and records the error" | ended-work rule |
| | "other refusal keeps the schedule" | failure rule |
| | "missed interval slots do not fire and set skipped" | catch-up rule |
| | "a missed one-shot fires once late" | one-shot catch-up |
| | "re-arms from the store after a restart" | restart |
| | "run_now fires without moving nextRun" | manual run |
| `test/store.test.ts` | "soonest picks the enabled row with the earliest nextRun" | query |
| `test/tools.test.ts` | "an agent makes, shows, updates, runs and removes a ticker in its session" | CRUD as the agents |
| | "a viewer's tool calls are refused with the ticks they need" | ticks |
| | "a make in a project needs Editor there" | role check |
| `test/tick-pane.test.tsx` | "the pane shows config and status; edit controls only with Write" | pane |

Commands: `npm run check`, `npm test`, `npm run test:page`, `pi-roam plugin
check`.

## Dev plan

| Stage | Work | Proof |
| --- | --- | --- |
| 0 | Scaffold with `pi-roam plugin new` in a temp folder (it refuses an existing folder), move the files into this repo, `npm install --ignore-scripts`, commit | `npm run check` exit 0, `npm test` pass |
| 1 | `plugin.ts`, `messages.ts`, `contract.ts`, `store.ts`, `server.ts` (`thingServer`, `making`, `deleted`) | `test/server.test.ts` and `test/store.test.ts` pass |
| 2 | `clock.ts` and its wiring in `server.ts` (`SessionControl.send`) | `test/clock.test.ts` passes |
| 3 | `worker.ts` tools | `test/tools.test.ts` passes |
| 4 | `web.tsx`, `tick-pane.tsx` | `npm run test:page` passes, `npm run check` exit 0 |
| 5 | Install as a folder source in the running Pi (`pi-roam plugin install ~/pi-ticker --yes`), Apply, test with a 1-minute ticker in a scratch session, then the anno6 watcher | manual: one plugin input after 60 s, `runCount` 1, off stops it, `pi-roam restart` keeps the next slot |

Each stage builds on the one before it.

## Acceptance criteria

- `npm run check` exits 0.
- `npm test` passes with no wall-clock wait above 1 s.
- `npm run test:page` passes.
- `pi-roam plugin check` reports no findings; `pi-roam plugin list` shows the
  plugin on.
- In the chat's "+ New" list a "Ticker" entry appears; choosing it opens the
  ticker's pane.
- In a scratch session, a ticker with `everyMs: 60000` produces one plugin
  input per minute, visible in the transcript, and its pane shows `runCount` and
  the last run.
- Setting the ticker to off stops the inputs at the next check.
- The user can delete a ticker through the standard thing management.
- `pi-roam restart` while a ticker is enabled keeps firing at the next slot,
  with no double input for the same slot.

## Decisions taken

1. `make` rung: Editor (people and agents). Accepted for a single-owner Pi.
2. No "New ticker" button in a list; agents make tickers, the user deletes them.
3. The ticker's view in a session pane (from "+ New") replaces a separate list
   view and a rail menu item.

## Open questions

None for Stufe 1.

## Findings while building (Stufe 1)

**Blocker: a third-party plugin cannot send an input to a session.** The public server API is
`@earendil-works/pi-roam/v1` and `@earendil-works/pi-roam/v1/server` (`KINDS.server.hostPackages`
in Pi Roam 1.12). `SessionControl` lives in `@earendil-works/pi-roam/v1/sessions`, a built-in
plugin contract. The plugin build refuses that import for a plugin outside Pi Roam's own
repository ("outside the plugin's root"). `/v1` and `/v1/server` do not re-export
`SessionControl`, and no other public contract places an input in front of a session's agent.

What this blocks: the server clock's send (`fireJob`). What works and is tested: the kind
(`ticker.tick`), the store, the schedule rules, the clock logic with injected time and send, the
agent tools (`make`, `show`, `update`, `set_enabled`, `run_now`; deletion is the built-in `remove`
tool's) and the pane.

Options:

1. **Self-waking ticker in its own session (public API only).** The ticker lives in a session. Its
   agent calls a plugin tool whose gate parks the call until the ticker's `nextRun`
   (`{ sleep: { signals, until } }`). The worker stays up until the deadline. The tool returns when
   due, the agent does the tick's work in that session and parks again. Limits: one worker process
   per ticker session for the whole wait; the tick wakes its own session, not another one; waking
   another session needs the built-in agent-to-agent message from that agent.
2. **Extend the public API.** Ask Pi Roam for a public input contract (`SessionControl` in
   `/v1/server`, or `/v1/sessions` published to third-party server facets). The design as written
   then works unchanged.
3. **Install the plugin as a built-in** in a Pi Roam checkout (`apps/roam/plugins/ticker`), where
   `/v1/sessions` is importable. That ties it to a checkout instead of a folder source.

**Second blocker (found while building Option 1): a third-party plugin cannot add agent tools.**
`WORKER_MODULES` of Pi Roam 1.12 also holds only `@earendil-works/pi-roam/v1` and
`@earendil-works/pi-roam/v1/worker`. The agent-tool helpers (`thingTools`, `makeAsAgents`,
`getThingWith`, `answered`, `defineTool`, `HarnessPlugins`) live in `/v1/worker/harness`, the
harness plugin's contract. The plugin build refuses it the same way: "outside the plugin's root".
The docs say the opposite (target-api section 2: built-ins and third-party plugins use the same API,
no internal tier; writing-plugins.md step 4 points to the agent-tool recipe that imports it).

What that means for Option 1: kind, store and pane work and are tested (13 tests pass). The worker
facet with `ticker__tick__wait` (a tool whose `execute` returns `{ kind: "sleep", until }` to park
until the ticker's next run) is written; its 3 harness tests fail because the facet does not build
as a third-party plugin. Both blockers have the same fix: publish `/v1/worker/harness` and
`/v1/sessions` (or an input contract) to third-party facets.

## Findings while building (Stufe 1)

**Blocker: a third-party plugin cannot send an input to a session.** The public server API is
`@earendil-works/pi-roam/v1` and `@earendil-works/pi-roam/v1/server` (`KINDS.server.hostPackages`
in Pi Roam 1.12). `SessionControl` lives in `@earendil-works/pi-roam/v1/sessions`, a built-in
plugin contract; the plugin build refuses the import for a plugin outside Pi Roams
