# pi-ticker

[![CI](https://github.com/adrianhoehne/pi-ticker/actions/workflows/ci.yml/badge.svg)](https://github.com/adrianhoehne/pi-ticker/actions/workflows/ci.yml)
[![coverage](https://codecov.io/gh/adrianhoehne/pi-ticker/branch/main/graph/badge.svg)](https://codecov.io/gh/adrianhoehne/pi-ticker)

Schedule a prompt and wake up your agent to fulfill an action — two plugins, two ways to get there.

## Why

If an agent acts as an orchestrator, it should look at its worker agents from time to time. In my case
that is another Pi session on another computer, running in a tmux session. Still, I want to be able to
talk to it at any time, and it should not busy-wait all the time. That is why this plugin exists: it is
like an alarm that reminds agents to do something.

## What it does and how it works

Two ways to put a scheduled prompt in front of an agent. This repository carries both plugins.

### The ticker plugin

A [Pi Roam](https://pi.dev) plugin that gives a session's agent scheduled prompts by **parking** it: a
ticker belongs to a session; the agent parks on a tool call until the ticker's next run, does the prompt
in its own session, and parks again.

- A ticker is a thing of the kind `ticker.tick`: a prompt, either an interval or a one-shot time, and an
  on/off switch. It lives in a session (tools make them only there; a ticker made higher up is inherited
  by the sessions below).
- `ticker__tick__wait` parks the agent until `nextRun` (a Durable deadline sleep). The session's worker
  stays up meanwhile. When the time comes the tool claims that slot once, writes the run, moves the
  schedule and answers `due: true`; the agent does the prompt and calls `wait` again. A second call on
  the same slot gets `due: false`.
- A prompt section tells the agent to call `wait` at the end of its turn for every ticker of its session
  that is on.
- **A limit, honestly:** while a ticker is on, the session is busy until its next run — Pi Roam places new
  chat messages only at generation boundaries, and a parked wait ends none. Typed messages wait in the queue
  (or need a Stop, which withdraws them). That is Durable's behaviour, not a bug; use the nudge when the
  chat must stay free.

### The nudge plugin

**Nudge** (`nudge.nudge`) places each due prompt into the target session through the sessions plugin's
`SessionControl` — the same door a webhook's news or canvas's sends use. Nothing parks: the session's agent
is not held, a busy one gets the message queued (`followUp`), an idle one starts working on it.

- A nudge is a thing with a prompt, either an interval or a one-shot time, and an on/off switch, made like
  a ticker: **+ New → Nudge**, or from an agent with `nudge__nudge__make`. The target is the session it
  lives in, or any session by its id.
- Agent tools (code mode, namespace `nudge__nudge`): `make`, `show`, `update`, `set_enabled` — the ticker's
  verbs minus `wait`: a nudge never parks, so there is nothing to wait for; it arrives as a message.
- A failed send (a target that is no session) is recorded on the nudge's row (`Last status: failed`,
  `Last error`); its slot is spent either way — the schedule moves on, never loops on a refusal.

### When to use which

**Nudge** when the chat must stay free, or the prompt belongs to another session — a nudge arrives whenever
the target can take it, but an idle-free chat may delay it. **Ticker** when the prompt must happen exactly
on its slot inside this session's own run loop and blocking its chat until then is fine — the price of that
guarantee is a busy session in between.

## Requirements

- Pi Roam 1.12.0 (the plugin uses the public `/v1`, `/v1/server`, `/v1/worker` and `/v1/web` entry points)
- For the tests: Node 26.15.1 or newer, and Chrome or Chromium for the component tests

## Install

```sh
pi-roam plugin install git:github.com/adrianhoehne/pi-ticker    # a git URL or ref works too
pi-roam apply                                            # or Apply on the Plugins page
```

`pi-roam plugin install` also takes `npm:<package>` and a local folder. No restart is needed, only an
apply. `pi-roam plugin list` should then show `ticker  on  <folder>  0.2.2`.

## Use — the ticker

- **From the agent.** "Create a ticker that checks X every 30 minutes, then wait for it." The agent calls
  `ticker__tick__make` and `ticker__tick__wait`. Once parked, the next wake happens on its own.
- **By hand.** In a session, **+ New → Ticker**. The form asks for the prompt and either an interval in
  minutes or a one-shot time. Picking it opens the ticker's pane beside the chat.
- **The pane** shows on/off, next run, last run, last status and run count. With Write it offers the
  switch, the prompt, the interval (in minutes) or the one-shot time, and Save.
- **Stop:** the switch in the pane, or `ticker__tick__set_enabled`. Turning a ticker back on restarts its
  schedule: an interval from now, a one-shot at its time (refused once that time has passed).
- **Delete:** the usual thing management (row menu, the session's Things list, Settings → Manage →
  Delete), or the built-in `remove` tool.

How to write a prompt that the agent actually follows, run after run, is in
[ticker/docs/writing-ticker-prompts.md](ticker/docs/writing-ticker-prompts.md) (agents read it as
`ticker:writing-ticker-prompts` with the docs tools).

## Use — the nudge

- **From the agent.** "Remind this session every 30 minutes to check X." The agent calls
  `nudge__nudge__make`; nothing waits — the prompt arrives as a message when due, whether or not you are
  working. To reach *another* session, name its id (`session`).
- **By hand.** In any place, **+ New → Nudge**. The form asks for the prompt, either an interval in minutes
  or a one-shot time, and optionally the target session's id (empty: the session the nudge lives in).
- **The pane** shows on/off, the target session, next run, last run, last status (`sent` / `failed`), the
  last error and the run count. With Write it offers the switch, the prompt, the interval or the one-shot
  time, and Save.
- **Stop:** the switch in the pane, or `nudge__nudge__set_enabled`. Turning a nudge back on restarts its
  schedule: an interval from now, a one-shot at its time (refused once that time has passed).
- **Delete:** the usual thing management, like the ticker's.

## Agent tools

Behind code mode, in the namespace `ticker__tick`:

| Verb | What it does |
|---|---|
| `make` | Makes a ticker in this session: `name`, `prompt`, `everyMs` or `at`, `enabled`. Answers `{ tick }`. |
| `show` | Reads a ticker's row: prompt, schedule, enabled, last run, last status, run count. |
| `update` | Changes the prompt or the schedule; names only what changes. |
| `set_enabled` | Switches the ticker on or off. |
| `wait` | Parks until the ticker's next run, claims that slot once, answers `{ due, tick, row }`. `due: true`: do the prompt now, then call `wait` again. `due: false`: the ticker is off, or another call took the slot. Main conversation only. |

And behind code mode, in the namespace `nudge__nudge`:

| Verb | What it does |
|---|---|
| `make` | Makes a nudge in this session: `name`, `prompt`, `everyMs` or `at`, `enabled`, optionally `session` (the target, any session by id). Answers `{ nudge }`. |
| `show` | Reads a nudge's row: prompt, target, schedule, enabled, last run, last status, last error, run count. |
| `update` | Changes the prompt or the schedule; names only what changes. |
| `set_enabled` | Switches the nudge on or off. |

No `wait`: a nudge never parks — it arrives as a message when due.

## Limits

- **A ticker wakes its own session.** The ticker parks its own session's agent, so a tick reaches that
  session alone. For another session — or when the chat must stay free — use `nudge`, whose target is any
  session by id.
- **No parked `wait`, no tick.** The schedule runs only while the session's agent has a `wait` parked.
  A ticker switched off and on again stays silent until someone talks to the session.
- **A waiting ticker keeps a worker process up** until `nextRun`. One long sleep is one process per
  ticker session.
- A schedule change or a stop reaches a parked `wait` within 60 seconds (`REREAD_MS`); the wait parks in
  bounded steps and reads the ticker again each time.
- A ticker made above a session (a project, Global) is inherited by the sessions below; the first agent
  that waits on it fires it in its own session.
- Interval: 60 000 to 2 592 000 000 ms (1 minute to 30 days). Prompt: 1 to 8 000 characters. Exactly one
  of interval and one-shot time; a one-shot time in the past is refused.
- A one-shot fires once and switches itself off. There is no retry before the next slot, no cron
  expression, no guard before the model call and no webhook trigger.
- The tick does not appear as its own entry kind in the transcript.

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check        # tsc, Biome, pi-roam plugin check
npm test             # 37 tests: schedule rules, claim rules, wait steps, kind server, agent tools, time helpers
npm run coverage     # the same with coverage, writes coverage/lcov.info and coverage/spec.txt
npm run test:page    # 4 component tests in Chromium (needs CHROME/CHROMIUM_BIN, see below)
```

`npm run test:page` finds Chrome or Chromium on the `PATH`, or `CHROMIUM_BIN` names one. If your
`/usr/bin/chromium-browser` is a Snap wrapper that hangs headless, point it at a real binary, for example
Playwright's:

```sh
CHROMIUM_BIN=~/.cache/ms-playwright/chromium_headless_shell-*/chrome-linux/headless_shell npm run test:page
```

CI runs the same steps on every push and pull request (`.github/workflows/ci.yml`): check, tests with a
coverage gate (`scripts/coverage-check.mjs`, default `MIN_LINES=100`), coverage in the job summary and as an
artifact, then the component tests.

### Repository layout

The plugin sits in [`ticker/`](ticker/) and `package.json` lists it in `chord.plugins`, so the repository's
`node_modules` lies outside the plugin folder. That is deliberate: on Pi Roam 1.12.0 a plugin at its
repository root with its own `node_modules` cannot build facets that import built-in contracts in its
tests ("outside the plugin's root", [earendil-works/pi#13753](https://github.com/earendil-works/pi/issues/13753)).
The fix is merged but not released yet; the layout keeps the tests green without it.

### Coverage

Node's coverage covers the files the test process loads: `contract.ts`, `messages.ts`, `plugin.ts`,
`server.ts`, `store.ts`, `time.ts` and `wait-step.ts` are at 100 % lines (87.90 % branches, 97.83 %
functions). `worker.ts` (bundled by esbuild for the worker) and `web.tsx` (runs in Chromium) are not
instrumented; they are covered by the harness tests and the component tests. The coverage gate also
fails when one of the seven expected files is missing from `lcov.info`.

## Status

Version 0.2.2, experimental.

## License

MIT, see [LICENSE](LICENSE).
