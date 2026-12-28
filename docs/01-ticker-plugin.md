---
status: proposed
description: A generic Pi Roam ticker plugin (Stufe 1): ticker things a session's agent manages with CRUD tools, a server-side clock that wakes a target session with a prompt, and a list view plus per-ticker Settings face.
---

# 01 — Ticker plugin (Stufe 1)

A ticker wakes a session's agent on a schedule with a prompt. One ticker is one
thing (`adrian.ticker.tick`). The plugin is generic: nothing in it names a
project, a host, or an SSH command.

## Scope

In Stufe 1:

- A thing kind whose things are tickers: target session, prompt, interval or
  one-shot time, on/off.
- A server-side clock that fires due tickers by sending an input to the target
  session (`SessionControl.send`).
- Agent tools for CRUD: `make`, `show`, `update`, `set_enabled`, `run_now`,
  `remove`.
- A page: a "Ticker" view on every place listing its tickers, and a Settings
  face per ticker (config and status).

Not in Stufe 1 (Stufe 2): cron expressions, a transcript entry renderer, a
guard before the model call, webhook triggers, retry before the next slot, a
`whenBusy` choice.

## Names and layout

| Name | Value |
| --- | --- |
| Plugin | `adrian.ticker` (placeholder, change before publishing) |
| Kind | `adrian.ticker.tick` (short `tick`), `configuration: true` |
| Store | `adrian.ticker.store` (`tickerPlugin.local("store", …)`) |
| Views | `tickerPlugin.view("tickers")` (list), `tickerPlugin.view("status")` |
| Agent tools | `adrian__ticker__tick__make`, `__show`, `__update`, `__set_enabled`, `__run_now`, `__remove` |

Files:

```text
plugin.ts        tickerPlugin = plugin("adrian.ticker")
messages.ts      en/de texts
contract.ts      TickKind, TickRow, TickConfig, TickStatus, view ids
store.ts         TickStore (table + named queries + methods)
server.ts        thingServer for TickKind, TickClock, `deleted`
clock.ts         TickClock (timer loop, injectable now/sleep) — testable
worker.ts        thingTools for TickKind
web.tsx          thingPage, workspaceView, Translations
tickers.tsx      list view component
tick-settings.tsx  Settings face component
test/            server, clock, tools, page tests
```

## Kind: `adrian.ticker.tick`

Configuration kind (`configuration: true` on `thingPage`): a ticker shapes what
happens at its place and below. It is made where an Editor may (`make:
{ atLeast: editor }`). `placeAtLeast` stays at its default. `override` stays
additive: several tickers per place.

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

## Store: `adrian.ticker.store`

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

Named queries (params `obj({})` unless noted):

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
2. No due row: sleep 60 s, repeat (bounded re-read picks up new tickers).
3. Next due at `nextRun`: sleep `max(0, nextRun - now())`, repeat.
4. Rows with `nextRun <= now()`: fire each, one at a time, in `nextRun` order.

Firing one row:

- `requestId = "ticker:" + thing + ":" + nextRun` (the due slot, stable across a
  restart) — a repeated fire for the same slot is delivered once.
- `SessionControl({ session: target }).send({ text: prompt, author: { kind:
  "plugin", plugin: "adrian.ticker", name: "Ticker" }, requestId, whenBusy:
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

Catch-up on start (and after any long sleep): an interval row whose `nextRun` is
more than one `everyMs` in the past does not fire for the missed slots. It
records `lastStatus = "skipped"` and sets `nextRun = now() + everyMs`. A one-shot
whose `at` is past fires once late.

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
`pi__things__workspace__workspaces` / `…__things({ kind:
"adrian__ticker__tick" })` or a make's answer. No list tool: the agent lists with
`pi__things__workspace__things({ kind: "adrian__ticker__tick" })`.

## Page (`web.tsx`)

- `thingPage(self, TickKind, { title, icon, views: [], configuration: true,
  settings: { component: TickerSettings, read: TICK_READ } })`. The Settings face
  shows the config fields (editable with Edit, read-only otherwise) and the
  status lines (next run, last run, status, error, count). Controls each need
  their tick.
- `workspaceView(self, { id: TickerListView, title: messages.message("tickers"),
  component: Tickers, read: [] })` — the "Ticker" view on every place. The
  component lists the place's tickers with `useThings(workspace, { kind:
  TickKind })`, reads each row's status with `useHeldEach(TickKind, rows,
  TICK_READ)`, and shows name (link to the ticker's face), target, schedule,
  on/off, next and last run. All four list states show: loading, empty,
  unavailable (`Unavailable`), failed (`ErrorLine`).
- Reachable by link; a coding-rail row menu item opening the view is added with
  the recipe "I want a menu item on the coding rail's rows" if the view is not
  discoverable enough.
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
  session, without Send in that session. Accepted for a single-owner Pi; a
  shared Pi needs `make: { atLeast: admin }` or a fixed target. See open
  questions.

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
| | "missed slots collapse to one" | catch-up rule |
| | "re-arms from the store after a restart" | restart |
| | "run_now fires without moving nextRun" | manual run |
| `test/store.test.ts` | "soonest picks the enabled row with the earliest nextRun" | query |
| `test/tools.test.ts` | "an agent makes, shows, updates, runs and removes a ticker in its session" | CRUD as the agents |
| | "a viewer's tool calls are refused with the ticks they need" | ticks |
| | "a make in a project needs Editor there" | role check |
| `test/settings.test.tsx` | "the face shows config and status; edit controls only with Edit" | face |
| `test/tickers-view.test.tsx` | "the list shows rows and all four states" | list view |

Commands: `npm run check`, `npm test`, `npm run test:page`, `pi-roam plugin
check`.

## Dev plan

| Stage | Work | Proof |
| --- | --- | --- |
| 0 | Scaffold with `pi-roam plugin new` in a temp folder (it refuses an existing folder), move the files into this repo, `npm install --ignore-scripts`, commit | `npm run check` exit 0, `npm test` pass |
| 1 | `plugin.ts`, `messages.ts`, `contract.ts`, `store.ts`, `server.ts` (`thingServer`, `making`, `deleted`) | `test/server.test.ts` and `test/store.test.ts` pass |
| 2 | `clock.ts` and its wiring in `server.ts` (`SessionControl.send`) | `test/clock.test.ts` passes |
| 3 | `worker.ts` tools | `test/tools.test.ts` passes |
| 4 | `web.tsx`, `tickers.tsx`, `tick-settings.tsx` | `npm run test:page` passes, `npm run check` exit 0 |
| 5 | Install as a folder source in the running Pi (`pi-roam plugin install ~/pi-ticker --yes`), Apply, test with a 1-minute ticker in a scratch session, then the anno6 watcher | manual: one plugin input after 60 s, `runCount` 1, off stops it, `pi-roam restart` keeps the next slot |

Each stage builds on the one before it.

## Acceptance criteria

- `npm run check` exits 0.
- `npm test` passes with no wall-clock wait above 1 s.
- `npm run test:page` passes.
- `pi-roam plugin check` reports no findings; `pi-roam plugin list` shows the
  plugin on.
- In a scratch session, a ticker with `everyMs: 60000` produces one plugin
  input per minute, visible in the transcript, and the ticker's face shows
  `runCount` and the last run.
- Setting the ticker to off stops the inputs at the next check.
- `pi-roam restart` while a ticker is enabled keeps firing at the next slot,
  with no double input for the same slot.

## Open questions

1. `make` roles on a shared Pi: keep Editor, or Admin only (since a ticker can
   wake any session)? Default in Stufe 1: Editor, single-owner use.
2. Should the list view also offer a New button and run/on-off controls, or is
   the per-ticker Settings face enough for Stufe 1? Default: the face only.
3. Is the "Ticker" view discoverable enough by link, or is a coding-rail row
   menu item needed from the start? Default: link first, menu item if needed.
