# pi-ticker

A Pi Roam plugin with generic tickers: a ticker wakes a session's agent on a
schedule with a prompt. Tickers are things, so they live at a place, inherit
down, and can be disabled per place.

- Spec: [docs/01-ticker-plugin.md](docs/01-ticker-plugin.md) (Stufe 1)
- Plugin name: `adrian.ticker`
- Agent tools: `adrian__ticker__tick__make`, `__show`, `__update`,
  `__set_enabled`, `__run_now`, `__remove`
- UI: a "Ticker" view on every place, plus a Settings face per ticker

## Status

Spec stage. No plugin code yet.
