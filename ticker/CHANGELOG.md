## [0.2.0]

### Changed

- One slot fires once: `tickFire` became `claim({ slot, by })`, a guarded compare-and-set (kind
  version 2, store contract version 2, table version 2 with `lastSlot` and `lastClaim`).
- `wait` is replay-safe with a slot checkpoint, uses the harness clock, opens the ticker with the write
  tick before parking, and parks in bounded steps (60 s) so schedule changes reach it.
- `wait` stays in the main conversation (`scope: "main"`).
- `make` makes tickers in the session only.
- The pane edits prompt and schedule, shows times in local time, and uses one action per control.
- The make form refuses fractional minutes and text that is no time.

### Removed

- `lastError` and the `failed` status (no code path wrote them).

## [0.1.0]

### Added

- First version.
