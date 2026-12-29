# Nudge

Scheduled prompts that land in a session's chat without parking its agent. A nudge is a thing (`nudge.nudge`), made
by the person or an agent, with a prompt and either an interval or a one-shot time; the server's scheduler places
each due prompt into the target session through `SessionControl`, as any plugin's news does — the session's chat
stays free in between. Agents make and manage nudges with the tools `nudge__nudge__make`, `nudge__nudge__show`,
`nudge__nudge__update` and `nudge__nudge__set_enabled` (code mode); there is no `wait` — a nudge never parks.

The full documentation — install, use, how it differs from the ticker's parking wait, limits, development — is in
the [repository README](../README.md).

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```