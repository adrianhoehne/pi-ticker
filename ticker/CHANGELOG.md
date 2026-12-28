## [0.2.2]

### Added

- A tool card for `ticker__tick__wait`: its line in a script's calls says "Waited for ticker" / "Waiting
  for ticker" with its own icon, and the run's summary counts it, instead of the generic card words.
- `ticker/docs/writing-ticker-prompts.md`: a guide for writing ticker prompts the agent follows run
  after run (numbered every-run steps, unconditional trace, time rules, timeouts, report triggers,
  off-limits list, the silent-wait failure). Agents read it as `ticker:writing-ticker-prompts`.

### Changed

- Pre-release, nobody else uses it: kind, store contract and table are a single version 1 again. No
  version history, no `evolve`/`evolveTable`, no migration. Existing local plugin data is reset (the
  store table and the old ticker thing go).

## [0.2.1]

### Fixed

- A parked `wait` acts on the row it re-reads: it parks only while the ticker is on and still holds the
  parked slot, so a stop, a re-enable or a moved schedule really lands within 60 s (`waitStep` in
  `ticker/wait-step.ts`).
- `notDue` (clock skew between harness and store) parks until the slot instead of burning the retries
  into a false `due: false`.
- The prompt section renders only where `wait` is offered (the main conversation); subagents are no
  longer told to call a tool they cannot call.
- Intervals that are not whole minutes show cleanly in the pane (whole minutes or up to two decimals).
- The coverage gate says which check failed (missing file vs threshold).

### Changed

- The version-1 kind base keeps 0.1.0's row (`failed`, `lastError`); version 2 changes the state and
  results to the new row. The table's v2 step maps a `failed` status to `idle`.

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
