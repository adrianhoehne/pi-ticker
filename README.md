# pi-ticker

A Pi Roam plugin with generic tickers: a ticker wakes a session's agent on a
schedule with a prompt. Tickers are things, so they live at a place, inherit
down, and can be disabled per place.

- Spec: [docs/01-ticker-plugin.md](docs/01-ticker-plugin.md) (Stufe 1)
- Plugin name: `ticker` (placeholder until published)
- Agent tools: `ticker__tick__make`, `__show`, `__update`, `__set_enabled`,
  `__run_now`, `__remove`
- UI: the ticker's own view in a session pane, opened from the chat's "+ New"
  list. Delete goes through the standard thing management.

## Status

Spec stage. No plugin code yet.
