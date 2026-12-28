# Writing ticker prompts

A ticker's prompt is the whole job description the agent gets on every run. This guide says how to
write one that the agent actually follows. Read the ticker's README first for the fields, the tools
and the limits.

## What the agent does with the prompt

- Each run is a new turn of the same session's agent: it wakes when `ticker__tick__wait` answers
  `due: true`, reads the `prompt`, works, reports, and calls `wait` again.
- The plugin passes the prompt through unchanged. It cannot see whether the steps were followed, so
  everything that must happen every run has to be written down as a rule.
- The prompt may hold 1 to 8000 characters.

## Rules that hold up in practice

1. **Number the steps and say what happens every run.** Agents drop steps they think are redundant
   ("nothing changed, so no update"). If a trace matters, order it unconditionally and give it the run
   number: "update the report on every run, even when only the run number changes".
2. **Write time-based rules so the agent can check them.** "Check tests at most once every 30
   minutes" leaves the agent guessing which measurement counts. Name the last measurement, or tell it
   to run the check when it cannot find one in the session's history: "if the last `cargo test` in this
   conversation is older than 30 minutes (or unknown), run it".
3. **Put a timeout on every command, in the prompt.** Show the exact call:
   `timeout 60 ssh -o BatchMode=yes <host> '…'`. Say that exit code 124 means hung and that the agent
   reports it.
4. **Name the numbers to read, and the traps.** If a status line has two numbers and one is easy to
   misread, say which one counts: "`CH..%` is the cache hit ratio, not context; only the number before
   the `/` counts".
5. **Define the default report and the triggers.** One line when all is fine ("ok, nothing to do —
   <context>"), and an explicit list of what counts as a reason to report (process or session gone,
   idle waiting for a decision, tests red, blocker or exit 124, context over 85 %, finished step with
   no running task). Do not ask the agent to judge whether it should report.
6. **Say what is off-limits.** Name the folder, the host and the actions: "read-only; do not change
   anything in ~/project; no starts of X". A ticker is a watcher unless its prompt says otherwise.
7. **Ask for a visible trace per run.** A widget entry, a file, a line in a log — something with the
   run number, written on every run. Then a human can check the cadence. `runCount` and `lastRun` in
   the ticker pane prove the tick fired, not that the work happened.
8. **Check the trace once, then tighten the prompt.** If the agent skips a step twice, make the step
   unconditional or move it to an absolute rule; do not rely on the agent remembering.

## Skeleton

```text
<What> on <machine>: <one sentence>.

Every run:
1. Measure (read-only; every command with timeout, ssh with -o BatchMode=yes <host>):
   - <command 1>: what it shows
   - <command 2>: what it shows
   - <test command>, if the last one in this conversation is older than N minutes (or unknown)
2. Read the numbers right: <trap>.
3. Write the run trace: <widget/file> with stand = now, run number = last + 1, <fields>.
4. Report only on: <triggers>. Otherwise one line: "ok, nothing to do — <number>".
5. Never change <folder/host>. No <starts>.
```

## When a run does not happen

The schedule runs only while a `wait` is parked. A model error that ends a turn without a tool call
(some providers put the call into the reasoning text; the turn ends with `stop` instead of a tool use)
leaves nothing waiting, and the ticker stays silent until someone writes to the session. The pane
shows `lastRun` and `runCount`, and `nextRun` in the past is the sign: open the session and ask the
agent to call `wait` again.

## Related

- Ticker plugin README: fields, tools, limits, deleting.
- `ticker:writing-ticker-prompts` is this guide; agents read it with the docs tools.
