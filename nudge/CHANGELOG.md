# Changelog

## [0.1.0]

### Added

- Agent tools (code mode, `nudge__nudge`): `make`, `show`, `update`, `set_enabled`, plus a prompt section
  telling the agent what a nudge is and that it never waits for one.
- The nudge: scheduled prompts that land in a session's chat without parking its agent. A nudge is a thing
  (`nudge.nudge`) with a prompt, an interval or a one-shot time and an on/off switch; the server's scheduler
  claims each due slot once (guarded, like the ticker's claim) and places the prompt through the sessions
  plugin's `SessionControl` as the plugin's own input. A failed send is recorded on the row and the slot is
  spent either way. Pane and make form mirror the ticker's; the target defaults to the session the nudge lives
  in and can name any session by id.